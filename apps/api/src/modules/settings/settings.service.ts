import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { PrismaClient } from "@places/db";
import { LIST_DEFAULTS, LIST_GROUPS, LOCKED_VALUES, ListEditors, SETTINGS, type HolidayInput, type HolidayView, type ImportDone, type ListKey, type SettingKey, type Settings } from "@places/contracts";
import { DEFAULT_CHARITY_PCTS, DEFAULT_OFFICE_MANAGER_PCT, DEFAULT_RECOMMEND_TOLERANCE_PCT, DEFAULT_STALE_NEAR_CLOSE_DAYS, LEAD_STAGES, SETTING_OWNERS, asListValues, canChangeList, canEditSetting, isQualifiedAfter, listActions, listChangeProblem, channelTypesChange, readableSettings, type SettingEditor } from "@places/domain";
import { PRISMA } from "../../core/database/database.module";
import { AuditService } from "../../core/audit/audit.service";
import { BusinessTimeService } from "../../core/business-time/business-time.service";
import type { CurrentUser } from "../../core/auth/current-user.decorator";
import { IMPORT_TX, type ParsedSheet } from "../../core/http/import";

/** What a setting is until the admin changes it (the seed writes the client's real lists). */
const LIST_KEYS = Object.keys(LIST_DEFAULTS) as ListKey[];
const isList = (key: SettingKey): key is ListKey => (LIST_KEYS as string[]).includes(key);
const DEFAULTS: Settings = {
  ...(Object.fromEntries(LIST_KEYS.map((k) => [k, LIST_DEFAULTS[k].map((value) => ({ value, active: true }))])) as Pick<Settings, ListKey>),
  leaveTypes: [{ name: "سنوية", days: 21 }],
  whatsappDailyLimit: 250,
  notificationsFrom: "notifications@places.com",
  leadLogRoles: [], // only the admin until the admin picks more (1.25)
  channelTypes: {}, // «نوع الـ Channel»: none until the marketing types them (client, 22 Nov)
  listEditors: {}, // every list with its department (or «master: edit») until the admin sets it up (#186 · M-13 4.1)
  procurementBigApprovers: [], // the seed writes the client's (M-08 Q44)
  recommendTolerancePct: DEFAULT_RECOMMEND_TOLERANCE_PCT, // the proposed ±20% until the client confirms (M-03 7.2)
  tlTiers: [{ below: 70, percent: 4 }, { below: null, percent: 6 }], // the client's example (voice note 6)
  opsCommissionPct: 0, // client 14/12: no operations % any more (a fixed quarterly bonus instead); kept only so old settings read
  externalCommissionPct: 0,
  officeManagerPct: DEFAULT_OFFICE_MANAGER_PCT, // client 2/12: Nancy 0.5%
  charityPcts: [...DEFAULT_CHARITY_PCTS], // client 2/12: «3%، 3.5%»
  dashboardStaleNearClose: DEFAULT_STALE_NEAR_CLOSE_DAYS, // proposed until the client names it
};

/** M-13: the lists and rules the system is built on, editable without a developer. Every change is audited. */
@Injectable()
export class SettingsService {
  constructor(@Inject(PRISMA) private readonly db: PrismaClient, private readonly audit: AuditService, private readonly time: BusinessTimeService) {}

  async all(db: Pick<PrismaClient, "setting"> = this.db): Promise<Settings> {
    const rows = await db.setting.findMany({ where: { key: { in: Object.keys(SETTINGS) } } });
    // a list written before values could be switched off is read as all active (the migration converts them too)
    return { ...DEFAULTS, ...Object.fromEntries(rows.map((r) => [r.key, isList(r.key as SettingKey) ? asListValues(r.value) : r.value])) } as Settings;
  }

  /** GET /settings: the money / people rules only for the settings screen and finance (M-13 2.2 · PRIVATE_SETTINGS). */
  async forReader(me: CurrentUser) {
    return readableSettings(await this.all(), me.grants.can("master", "view") || me.grants.can("finance", "view"));
  }

  /**
   * The «الإعدادات» screens' save. A list: by the roles / people set for it and for what the save does (add, or
   * switch off / back on), its department until it's set up (#186). Who those are: «access: edit». The rest: by
   * whose setting it is (M-13 4.1 · SETTING_OWNERS).
   */
  async change(me: CurrentUser, key: SettingKey, value: unknown) {
    if (key === "listEditors") {
      if (!me.grants.can("access", "edit")) throw new ForbiddenException("مين يعدّل القوايم بيتحدد من الأدوار والصلاحيات");
      await this.checkNames(ListEditors.parse(value));
      return this.set(me, key, value, "access");
    }
    // the checks run inside set()'s lock, against what the save before this one wrote (two saves at once)
    if (isList(key)) {
      const after = SETTINGS[key].parse(value);
      return this.set(me, key, after, "master", (s) => {
        const who = { id: me.id, roles: me.roles, masterEdit: canEditSetting(key, editorOf(me)) };
        const acts = listActions(s[key], after);
        const allowed = acts.length ? acts.every((a) => canChangeList(s.listEditors[key], a, who))
          : canChangeList(s.listEditors[key], "add", who) || canChangeList(s.listEditors[key], "off", who);
        if (!allowed) throw new ForbiddenException(`مش مسموحلك ${acts.includes("add") && !canChangeList(s.listEditors[key], "add", who) ? "تضيف في" : "توقّف أو ترجّع قيم في"} «${listLabel(key)}»`); // i18n-part: «مش مسموحلك تضيف في / توقّف أو ترجّع قيم في «…»»
      });
    }
    if (key === "channelTypes") {
      // the types under each channel: who adds to / switches off in the channels list does the same here (#186)
      const after = SETTINGS.channelTypes.parse(value);
      return this.set(me, key, after, "master", (s) => {
        const { problem, actions } = channelTypesChange(s.channelTypes, after, s.channels.map((c) => c.value));
        if (problem) throw new BadRequestException(problem);
        const who = { id: me.id, roles: me.roles, masterEdit: canEditSetting("channels", editorOf(me)) };
        const allowed = actions.length ? actions.every((a) => canChangeList(s.listEditors.channels, a, who))
          : canChangeList(s.listEditors.channels, "add", who) || canChangeList(s.listEditors.channels, "off", who);
        if (!allowed) throw new ForbiddenException("مش مسموحلك تعدّل أنواع الـ Channels");
      });
    }
    this.mustOwn(me, key);
    if (key === "leaveTypes") {
      // leave requests and balances are kept by the type's name (M-05 7.5): a type is never dropped or renamed, like a list value (M-13 2.1)
      const after = SETTINGS.leaveTypes.parse(value);
      return this.set(me, key, after, "master", (s) => {
        const problem = listChangeProblem(s.leaveTypes.map((t) => ({ value: t.name, active: true })), after.map((t) => ({ value: t.name, active: true })));
        if (problem) throw new BadRequestException(problem);
      });
    }
    return this.set(me, key, value, SETTING_OWNERS[key] === "access" ? "access" : "master");
  }

  /** M-13 4.1 · 2.2: a department manager changes his department's settings only; the money rules are the Super Admin's. */
  mustOwn(me: CurrentUser, key: string) {
    if (canEditSetting(key, editorOf(me))) return;
    const owner = SETTING_OWNERS[key];
    throw new ForbiddenException(owner === "super" ? "الإعداد ده لـ Super Admin بس" : owner === "access" ? "الإعداد ده بيتعدّل من الأدوار والصلاحيات" : "التعديل لـ Super Admin أو مدير القسم");
  }

  /**
   * For the «مين يعدّل» picker: the roles, the people still working here, and the roles with «master: edit» (who a
   * list not set up yet belongs to, shown as its starting point).
   */
  async listEditorOptions() {
    const [roles, people] = await Promise.all([
      this.db.role.findMany({ select: { key: true, label: true, permissions: { where: { module: "master" }, select: { actions: true } } }, orderBy: { label: "asc" } }),
      this.db.employee.findMany({ where: { user: { status: { not: "DISABLED" } } }, select: { userId: true, name: true }, orderBy: { name: "asc" } }),
    ]);
    return {
      roles: roles.map((r) => ({ key: r.key, label: r.label })),
      people: people.map((p) => ({ id: p.userId, name: p.name })),
      masterEdit: roles.filter((r) => r.permissions.some((p) => p.actions.includes("edit"))).map((r) => r.key),
    };
  }

  private async checkNames(editors: ListEditors) {
    const { roles, people } = await this.listEditorOptions();
    const known = new Set([...roles.map((r) => r.key), ...people.map((p) => p.id)]);
    if (Object.values(editors).some((e) => [...e.add, ...e.off].some((x) => !known.has(x)))) throw new BadRequestException("فيه دور أو شخص مش موجود");
  }

  /**
   * `module`: where the change was made, for the audit log (the Logs roles are set from a lead, under «access»).
   * `check`: the caller's rule, given the settings as they are under the lock. One save of a key at a time, so a
   * save made on an older copy of a list is refused («ماتتمسحش») instead of silently dropping what the other one added.
   */
  async set(me: CurrentUser, key: SettingKey, value: unknown, module = "master", check?: (now: Settings) => void) {
    const parsed = SETTINGS[key].parse(value);
    await this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`setting:${key}`}))`;
      check?.(await this.all(tx));
      const before = (await tx.setting.findUnique({ where: { key } }))?.value ?? DEFAULTS[key];
      if (isList(key)) {
        // M-13 2.1: values are switched off, never removed; the ones the system posts on stay on
        const problem = listChangeProblem(asListValues(before), parsed as Settings[ListKey], LOCKED_VALUES[key]);
        if (problem) throw new BadRequestException(problem);
      }
      await tx.setting.upsert({ where: { key }, create: { key, value: parsed }, update: { value: parsed } });
      await this.audit.record({ module, entity: "Setting", entityId: key, action: "update", userId: me.id, before, after: parsed }, tx);
    });
    return parsed;
  }

  /** Read-only: the stages and which ones make a lead Qualified come from the requirements (domain), not settings. */
  stages() {
    return LEAD_STAGES.map((s) => ({ stage: s, qualified: isQualifiedAfter(false, s) }));
  }

  /** The official holidays, earliest first, as «من … لحد …» (1.29). */
  async holidays(): Promise<HolidayView[]> {
    const rows = await this.db.holiday.findMany({ orderBy: [{ from: "asc" }, { to: "asc" }] });
    return rows.map((h) => ({ id: h.id, from: isoDay(h.from), to: isoDay(h.to), label: h.label,
      alarm: { week: h.weekAlarmAt?.toISOString() ?? null, day: h.dayAlarmAt?.toISOString() ?? null } }));
  }

  /**
   * client 14/12: the holiday's name, first day and number of days are changed in place. New dates send the notices
   * again (a week and a day before the new date). Audited old → new.
   */
  async updateHoliday(me: CurrentUser, id: string, h: HolidayInput, module = "master"): Promise<HolidayView> {
    if (module === "master") this.mustOwn(me, "holidays");
    const row = await this.db.$transaction(async (tx) => {
      const old = await tx.holiday.findUnique({ where: { id } });
      if (!old) throw new NotFoundException("الإجازة دي مش موجودة");
      const moved = isoDay(old.from) !== h.from || isoDay(old.to) !== h.to;
      const saved = await tx.holiday.update({ where: { id }, data: { from: asDate(h.from), to: asDate(h.to), label: h.label, ...(moved ? { weekAlarmAt: null, dayAlarmAt: null } : {}) } });
      await this.audit.record({ module, entity: "Holiday", entityId: id, action: "update", userId: me.id,
        before: { from: isoDay(old.from), to: isoDay(old.to), label: old.label }, after: h }, tx);
      return saved;
    });
    this.time.invalidate();
    return { id: row.id, from: isoDay(row.from), to: isoDay(row.to), label: row.label, alarm: { week: row.weekAlarmAt?.toISOString() ?? null, day: row.dayAlarmAt?.toISOString() ?? null } };
  }

  /**
   * `module`: added from M-13 («master»: the HR's calendar, M-13 3.1) or from «قواعد الليدز» («settings», whose
   * own permission guards it, 1.29), for the audit log.
   */
  async addHoliday(me: CurrentUser, h: HolidayInput, module = "master"): Promise<HolidayView> {
    if (module === "master") this.mustOwn(me, "holidays");
    const row = await this.db.$transaction(async (tx) => {
      const created = await tx.holiday.create({ data: { from: asDate(h.from), to: asDate(h.to), label: h.label } });
      await this.audit.record({ module, entity: "Holiday", entityId: created.id, action: "create", userId: me.id, after: h }, tx);
      return created;
    });
    this.time.invalidate();
    return { id: row.id, ...h };
  }

  /** All or nothing: a sheet with errors is fixed and uploaded again, so half a calendar never goes in. The same range twice keeps one row. */
  async importHolidays(me: CurrentUser, sheet: ParsedSheet<{ from: string; to?: string | undefined; label: string }>): Promise<ImportDone> {
    this.mustOwn(me, "holidays");
    if (sheet.errors.length) throw new BadRequestException(`الشيت فيه ${sheet.errors.length} خطأ · صلّحهم وارفعه تاني`);
    if (!sheet.rows.length) throw new BadRequestException("الشيت مفيهوش صفوف");
    await this.db.$transaction(async (tx) => {
      for (const { data: h } of sheet.rows) {
        const range = { from: asDate(h.from), to: asDate(h.to || h.from) }; // «لحد» empty = one day
        const same = await tx.holiday.findFirst({ where: range });
        if (same) await tx.holiday.update({ where: { id: same.id }, data: { label: h.label } });
        else await tx.holiday.create({ data: { ...range, label: h.label } });
      }
      await this.audit.record({ module: "master", entity: "Holiday", entityId: "import", action: "import", userId: me.id, after: { rows: sheet.rows.length } }, tx);
    }, IMPORT_TX); // a long sheet is two queries a row: past Prisma's 5 s default
    this.time.invalidate();
    return { imported: sheet.rows.length };
  }

  async removeHoliday(me: CurrentUser, id: string, module = "master") {
    if (module === "master") this.mustOwn(me, "holidays");
    await this.db.$transaction(async (tx) => {
      const h = await tx.holiday.findUnique({ where: { id } });
      if (!h) throw new NotFoundException("الإجازة دي مش موجودة");
      await tx.holiday.delete({ where: { id } });
      await this.audit.record({ module, entity: "Holiday", entityId: id, action: "delete", userId: me.id, before: { from: isoDay(h.from), to: isoDay(h.to), label: h.label } }, tx);
    });
    this.time.invalidate();
  }
}

// client 16/12 (Nancy): what «master: edit» lets him change goes through the part «تعديل الإعدادات» (open only while the
// action is); a list's own editors (#186) and «access: edit»'s keys don't ride on it
const editorOf = (me: CurrentUser): SettingEditor => ({ roles: me.roles, masterEdit: me.parts.open("master", "btnEdit"), accessEdit: me.grants.can("access", "edit") });
const asDate = (day: string) => new Date(`${day}T00:00:00Z`);
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

const LIST_LABELS = new Map<string, string>(LIST_GROUPS.flatMap((g) => g.lists.map(([k, label]) => [k, label] as const)));
const listLabel = (key: ListKey): string => LIST_LABELS.get(key) ?? key;
