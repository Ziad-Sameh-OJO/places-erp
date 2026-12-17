import { randomUUID } from "node:crypto";
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Prisma, PrismaClient } from "@places/db";
import { RecommendAnswers, activeValues, periodOf, type Recommendations, type UnitListInput } from "@places/contracts";
import type { DraftKind, LeadBulkFields, TrashLeadView, VisitUnitQuery, TlComment, TlNoteInput, LeadBatch, LeadBatchResult, UpdateLead, VisitInput, VisitOutcome, VisitRow, AddComment, AssignLead, ChangeStage, CreateLead, CreatedLead, DuplicateCheck, DuplicateCheckResult, LeadBoard, LeadLogRow, LogRoles, LeadTabCounts, MyCalls, SummaryQuery, LeadDetail, LeadFilters, LeadOptions, LeadRow, LeadSummary, Paged, SentLeads, SentLeadsQuery, DailyCallsInput } from "@places/contracts";
import { TL_COMMENT, seesTlComments, LEAD_STAGES, type VisitKind, visitStage, type LeadPlacement, type LeadStage, LeadRouter, isQualifiedAfter, placeNewLead, slaView, slaRulesOf, ruleRecipients, callGoal, callPeriodStart, firstCallOnTime, canSeeLeadLogs, ruleHas, fromDecimal, type ClientNeed, isNamedIn, goesToDraftAdmin, draftAdminAlarm, type LeadRules, changes, toDecimal, writesTlNote, sentNoAnswer, dayStart, localDate, dayCalls, TELESALES_CHANNEL, visitedFirst, commentVisible, commentsFromAfterTransfer, transferTargetAllowed, transfersLeads, quarterBounds, similarNames, channelTypeProblem, leadNeedsPhone, SAFWAT_DEALS_CHANNEL, needsReferrer, lineOf, routeKey, stageLabel, callOnceKey } from "@places/domain";
import { PRISMA } from "../../core/database/database.module";
import { EXPORT_LIMIT } from "../../core/http/excel";
import { AuditService } from "../../core/audit/audit.service";
import type { CurrentUser } from "../../core/auth/current-user.decorator";
import { ownedBy } from "../../core/authz/scope";
import { leadScope } from "./lead-scope";
import { type LeadDetailRecord, type LeadQuery, type LeadRecord, LeadsRepository } from "./leads.repository";
import { LeadUnitsRepository } from "./lead-units.repository";
import { LeadDuplicatesService } from "./duplicates.service";
import { LeadRulesService } from "./lead-rules.service";
import { NotificationsService } from "../../core/notifications/notifications.service";
import { SettingsService } from "../settings/settings.service";
import { BusinessTimeService } from "../../core/business-time/business-time.service";
import { InventoryService } from "../inventory/inventory.service";
import { DocumentsService } from "../../core/documents/documents.service";
import { unitListHtml, unitListLine } from "./unit-list";
import { hideClient, hideLeadDetail, hideLeadRow, hideListUnit, hideRecommended, keepFixedCreate, keepFixedUpdate, shownAnswers, shownLeadFilters } from "./lead-fields";
import { CompaniesService } from "./companies.service";
import { AttendanceService } from "../hr/attendance.service";
import { ClientsService } from "../clients/clients.service";

/** «PATCH /leads/:id/stage» when the lead went to the Draft Admin, out of the caller's scope (the drawer closes). */
type StageMovedAway = { id: string; stage: LeadStage; toDraftAdmin: true };

/** Out of scope or gone: the same answer, so it doesn't tell whether the lead exists. */
const NO_LEAD = "الليد ده مش موجود أو مبقاش معاك";
const openOf = (employeeId: string): Prisma.LeadWhereInput => ({ assignedToId: employeeId, archivedAt: null, stage: { notIn: ["DONE_DEAL", "NOT_INTERESTED", "CANCELLATION"] } });
const TELESALES = "telesales"; // role key (seed-data/roles.json)
/** The demo's Kanban shows the newest 30 cards of a lane; its header shows the real count. */
const CARDS_PER_LANE = 30;
const toDb = (s: LeadStage) => s.toUpperCase().replace(/ /g, "_") as never;
/**
 * NEAR_TO_CLOSE → «Near to Close»: the API speaks the stage names the team uses. The stages dropped in 14.5 keep their
 * names for the history (old audit lines in the Logs tab); no lead is on them any more.
 */
const STAGE_LABEL = new Map<string, string>([...LEAD_STAGES, "Follow up to Visit", "Follow up after Visit", "Follow up to Meeting", "Follow up after Meeting"]
  .map((s) => [s.toUpperCase().replace(/ /g, "_"), s]));

/** M-01 use cases. The rules themselves live in @places/domain; this class orchestrates them with the database. */
@Injectable()
export class LeadsService {
  constructor(
    @Inject(PRISMA) private readonly db: PrismaClient,
    private readonly repo: LeadsRepository,
    private readonly audit: AuditService,
    private readonly duplicates: LeadDuplicatesService,
    private readonly settings: SettingsService,
    private readonly time: BusinessTimeService,
    private readonly rules: LeadRulesService,
    private readonly notifications: NotificationsService,
    private readonly inventory: InventoryService,
    private readonly documents: DocumentsService,
    private readonly companies: CompaniesService,
    private readonly attendance: AttendanceService, // 7.3: a marked Visit re-reads that day
    private readonly unitSteps: LeadUnitsRepository, // 14.8: the units log (List of options) · 14.11: visited units first
    private readonly clients: ClientsService, // M-10: Done Deal makes the client's file; an old client's number joins it
  ) {}

  /** Sales see their own leads, a TL their team's, operations and the sales director all of them (M-01 4). */
  async list(me: CurrentUser, f: LeadFilters): Promise<Paged<LeadRow>> {
    const hidden = me.fields.hidden("leads");
    const [rows, total] = await this.repo.list(leadScope(me) as never, await this.query(f, hidden));
    const [names, sla] = await Promise.all([this.salespeopleNames(rows.map((r) => r.assignedToId)), this.slaClock()]);
    return { items: rows.map((r) => hideLeadRow(toRow(r, names, sla), hidden)), total, page: f.page, pageSize: f.pageSize };
  }

  /**
   * The filters as the repository applies them: minus those on hidden fields (M-09), and «التيم» (14.6) read as the
   * Team Leader's people. The caller's scope is still ANDed in the query, so a TL from another team finds nothing.
   */
  async query(f: LeadFilters, hidden: ReadonlySet<string>): Promise<LeadQuery> {
    const q = shownLeadFilters(f, hidden);
    // «بحث» finds the company spelled either way («اعمار» finds «إعمار مصر», client 22 Nov)
    const [team, movedFrom, wentTo, companyIds] = await Promise.all([f.teamLeaderId ? this.repo.teamOf(f.teamLeaderId) : undefined,
      f.previousOwnerId ? this.repo.movedFrom(f.previousOwnerId) : undefined, f.wentToId ? this.repo.wentTo(f.wentToId) : undefined,
      q.q && q.companySearch !== false ? this.companies.matchingIds(q.q) : undefined]);
    return { ...q, ...(team ? { team } : {}), ...(movedFrom ? { movedFrom } : {}), ...(wentTo ? { wentTo } : {}), ...(companyIds ? { companyIds } : {}) };
  }

  /**
   * «تقصد: …؟» under a search that may be a misspelt company (client, 22 Nov): the closest company names among the
   * leads this person sees — so picking one always finds something — and nothing when the company is hidden (M-09).
   */
  async companySuggestions(me: CurrentUser, q: string): Promise<string[]> {
    if (!q || me.fields.hidden("leads").has("company")) return [];
    return similarNames(q, await this.repo.companyNamesInScope(leadScope(me) as never));
  }

  /** The Kanban, lane by lane, so a lane's count is the real one and older leads aren't left out of it. */
  async board(me: CurrentUser, f: LeadFilters): Promise<LeadBoard> {
    const hidden = me.fields.hidden("leads");
    const [counts, rows] = await this.repo.board(leadScope(me) as never, await this.query(f, hidden), LEAD_STAGES.map(toDb), CARDS_PER_LANE);
    const total = new Map(counts.map((c) => [c.stage as string, c._count._all]));
    const [names, sla] = await Promise.all([this.salespeopleNames(rows.flat().map((r) => r.assignedToId)), this.slaClock()]);
    return { lanes: LEAD_STAGES.map((stage, i) => ({ stage, total: total.get(toDb(stage)) ?? 0, items: rows[i]!.map((r) => hideLeadRow(toRow(r, names, sla), hidden)) })) };
  }

  /** The KPI tiles («كل الليدز» · Fresh · Qualified · No Answer) and the saved views' counts, in the caller's scope. */
  async summary(me: CurrentUser, q: SummaryQuery): Promise<LeadSummary> {
    const now = Date.now(), DAY = 24 * 60 * 60 * 1000, period = periodOf(q); // 14.12: the leads that came in that quarter
    // the «Safwat Deals» tab's tiles are that channel's leads (both kinds), not the whole list's (client 2/12)
    const on: Prisma.LeadWhereInput = q.channel ? { channel: q.channel } : { kind: q.kind === "broker" ? "BROKER" : "CLIENT" };
    const [[total, fresh, qualified, noAnswer, interested, thisWeek, lastWeek], byStage, notInterested, rules, holidayMode] = await Promise.all([
      this.repo.summary(leadScope(me) as never, on, new Date(now - 7 * DAY), new Date(now - 14 * DAY), period ? quarterBounds(period) : null),
      this.repo.stageCounts(leadScope(me) as never, on), this.repo.notInterested(leadScope(me) as never, on), this.rules.get(), this.time.isHolidayToday(),
    ]);
    // client 17/12: the Not Interested card counts those waiting in the Draft Admin too
    const stages = { ...Object.fromEntries(byStage.map((c) => [STAGE_LABEL.get(c.stage) ?? c.stage, c._count._all])), "Not Interested": notInterested };
    // client 16/12 (Nancy): the tiles, the stages dashboard and the archive tab are parts of the page — a closed one
    // comes empty; so does a closed tab's (the «البروكرز» / «Safwat Deals» tiles). The rules below serve every reader.
    const tabOpen = q.channel === SAFWAT_DEALS_CHANNEL ? me.parts.open("leads", "tabSafwat") : q.kind !== "broker" || me.parts.open("leads", "tabBrokers");
    const tiles = tabOpen && me.parts.open("leads", "secKpis"), dash = tabOpen && me.parts.open("leads", "secStages");
    const archive = me.parts.open("leads", "tabArchive");
    return { total: tiles || dash ? total : 0, fresh: tiles ? fresh : 0, qualified: tiles ? qualified : 0, noAnswer: tiles ? noAnswer : 0, interested: tiles ? interested : 0,
      stages: dash ? stages : {}, thisWeek: tiles ? thisWeek : 0, lastWeek: tiles ? lastWeek : 0, holidayMode, slaRules: slaRulesOf(rules), slaOn: rules.sla.on,
      noAnswerRules: { hours: rules.noAnswer.hours, remindH: rules.noAnswer.remindH },
      drafts: archive && isNamedIn(rules.draft.see, { userId: me.id, roles: me.roles }) ? await this.repo.openDrafts("draft") : null,
      draftRules: { days: rules.draft.days, holdDays: rules.draft.holdDays },
      draftAdmin: archive && isNamedIn(rules.draftAdmin.see, { userId: me.id, roles: me.roles }) ? await this.draftAdminCounts() : null };
  }

  /** The Draft Admin tab's count and its Alarm (demo: «Alarm: n Not Interested / Cancellation مستنيين قرارك · m النهارده»). */
  private async draftAdminCounts() {
    const [total, waiting] = await Promise.all([this.repo.openDrafts("admin"), this.repo.draftAdminWaiting()]);
    const alarm = draftAdminAlarm(waiting, new Date());
    return { total, waiting: alarm?.waiting ?? 0, today: alarm?.today ?? 0 };
  }

  /** «الليدز» and «البروكرز» with the counts the current filters give (1.28). */
  async tabs(me: CurrentUser, f: LeadFilters): Promise<LeadTabCounts> {
    const [byKind, safwat, doneDeal] = await this.repo.tabCounts(leadScope(me) as never, await this.query(f, me.fields.hidden("leads")), SAFWAT_DEALS_CHANNEL);
    const counts = new Map(byKind.map((c) => [c.kind, c._count._all]));
    const shown = (part: string, n: number) => (me.parts.open("leads", part) ? n : 0); // client 16/12 (Nancy): a closed tab has no count
    return { client: shown("tabLeads", counts.get("CLIENT") ?? 0), broker: shown("tabBrokers", counts.get("BROKER") ?? 0), safwat: shown("tabSafwat", safwat), doneDeal: shown("tabDoneDeal", doneDeal) };
  }

  /** The filters' choices: campaigns, and the salespeople a person may filter by (a TL their team; sales nobody). */
  async options(me: CurrentUser): Promise<LeadOptions> {
    const scope = me.grants.scope;
    const people = scope === "own" ? Promise.resolve([]) : this.repo.salespeople(scope === "team" ? { id: { in: me.teamIds } } : {});
    const [campaigns, holders, assignable, creators] = await Promise.all([
      this.repo.campaigns(), people, transfersLeads(me.roles, me.grants.can("leads", "approve")) ? this.repo.routingPeople() : Promise.resolve([]),
      scope === "own" ? Promise.resolve([]) : this.repo.creators(leadScope(me) as never),
    ]);
    // demo leads.js «Sales» filter: the salespeople, then Telesales as «<name> (Telesales)»
    const tele = (p: { roles: string[] }) => p.roles.includes(TELESALES) && !p.roles.some((r) => r === "sales" || r === "tl");
    const salespeople = [...holders.filter((p) => !tele(p)), ...holders.filter(tele).map((p) => ({ ...p, name: `${p.name} (Telesales)` }))]
      .map(({ id, name }) => ({ id, name }));
    const teamLeaders = holders.filter((p) => p.roles.includes("tl")).map(({ id, name }) => ({ id, name })); // 14.6 «التيم»
    // 14.7: a Team Leader picks only from his own team (assign() enforces it)
    return { campaigns, salespeople, teamLeaders, creators, assignable: assignable.filter((p) => transferTargetAllowed(scope, me.teamIds, p.id)) };
  }

  /** The SLA as the list shows it, with «قواعد الليدز» (1.29: its times, its working hours) and the official holidays. */
  async slaClock(now = new Date()): Promise<SlaClock> {
    const [rules, calendar, holidayMode] = await Promise.all([this.rules.get(), this.time.calendar(), this.time.isHolidayToday(now)]);
    const slaRules = slaRulesOf(rules);
    return (r) => {
      if (!r.assignedAt || !rules.sla.on) return null; // not with a salesperson yet, or the SLA rule is switched off: no clock
      const stage = (STAGE_LABEL.get(r.stage) ?? r.stage) as LeadStage;
      const v = slaView({ stage, touched: r.touched, ownedByTelesales: r.ownedByTelesales, assignedAt: r.assignedAt }, now, { holidayMode, rules: slaRules, calendar });
      return v && { level: v.level, minutesLeft: v.minutesLeft, pct: v.pct };
    };
  }

  /** The lead drawer. A lead outside the caller's scope is a 404, not a 403: it doesn't say the lead exists. */
  async get(me: CurrentUser, id: string): Promise<LeadDetail> {
    const found = await this.repo.detail(leadScope(me) as never, id);
    if (!found) throw new NotFoundException(NO_LEAD);
    const { commentsFrom, ...lead } = found;
    const tlSide = seesTlComments(me.roles, me.grants.can("leads", "approve"), !!lead.assignedToId && lead.assignedToId === me.employeeId);
    lead.activities = lead.activities.filter((a) => commentVisible(a, commentsFrom, me.roles) && (a.kind !== TL_COMMENT || tlSide)); // 14.7 · Nancy 16/12
    const [salespeople, people, sla, { leadLogRoles }] = await Promise.all([
      this.salespeopleNames([lead.assignedToId]),
      this.repo.userNames([...new Set([...lead.activities.map((a) => a.byUserId), lead.tlNoteById, lead.createdById].filter(isId))]),
      this.slaClock(),
      this.settings.all(),
    ]);
    // client 16/12 (Nancy): the drawer's «Logs» tab is a part of its own too
    const canSeeLogs = canSeeLeadLogs(me.roles, leadLogRoles) && me.parts.open("leads", "drawerLogs");
    // the same lines the Logs tab lists: the lead's own records plus its audit trail
    const logCount = canSeeLogs ? lead.activities.length + (await this.repo.auditCount(id)) : null;
    const detail = toDetail(lead, salespeople, new Map(people.map((p) => [p.userId, p.name])), sla, me.fields.hidden("inventory"));
    // 1.24: «وافق على التأجيل» only for whom the lead rules name (the salesperson's TL by default)
    if (lead.assignedToId && detail.visits.some((v) => v.postpone?.status === "pending") && (await this.canDecidePostpone(me, lead.assignedToId))) for (const v of detail.visits) if (v.postpone) v.postpone.canDecide = v.postpone.status === "pending";
    // 1.33: the salesperson opening it has seen the Team Leader's note (off «مهامي النهارده»)
    if (lead.tlNoteAt && lead.assignedToId && lead.assignedToId === me.employeeId) await this.repo.markTlNoteSeen(lead.id, lead.tlNoteAt);
    // client 16/12 (Nancy): the Showings and the Activity come with the lead; a tab closed for him comes empty
    if (!me.parts.open("leads", "drawerShowings")) detail.visits = [];
    if (!me.parts.open("leads", "drawerActivity")) detail.activities = [];
    return { ...hideLeadDetail(detail, me.fields.hidden("leads")), canSeeLogs, logCount, canWriteTlNote: writesTlNote(me.roles) && me.grants.can("leads", "edit"), canTransfer: transfersLeads(me.roles, me.grants.can("leads", "approve")) };
  }

  /**
   * 1.33 · M-01 «الـ Team Leader يقدر يسجّل على ليد معيّن حاجة محتاجينها»: the TL (his team's leads), the Sales Director
   * or the admin writes it; it goes in the Activity and the audit in one transaction, and the salesperson is told
   * (demo leads.js tlFlag). An empty note clears it, quietly.
   */
  async setTlNote(me: CurrentUser, id: string, input: TlNoteInput): Promise<LeadDetail> {
    if (!writesTlNote(me.roles)) throw new ForbiddenException("ملاحظة الـ Team Leader بيكتبها الـ TL أو مدير المبيعات بس");
    const lead = await this.repo.tlNoteTarget(leadScope(me) as never, id);
    if (!lead) throw new NotFoundException(NO_LEAD);
    const note = input.note || null;
    await this.db.$transaction(async (tx) => {
      await this.repo.setTlNote(tx, id, note, me.id);
      await this.repo.addActivity(tx, id, "edit", note ? `ملاحظة TL: ${note}` : "ملاحظة الـ TL اتشالت", me.id);
      await this.audit.record({ module: "leads", entity: "Lead", entityId: id, action: "tl_note", userId: me.id, before: { tlNote: lead.tlNote }, after: { tlNote: note } }, tx);
    });
    const owner = note && lead.assignedToId ? await this.repo.ownerAccounts(lead.assignedToId) : null;
    if (owner?.userId && owner.userId !== me.id) {
      await this.notifications.notify({ event: "lead.tl_note", text: `الـ Team Leader كتب على ${lead.name}: ${note}`, link: `/leads?open=${id}`, to: [owner.userId] });
    }
    return this.get(me, id);
  }

  /** 1.24: whether this person approves postponing this salesperson's Visits (lead rules «visit.postpone»). */
  async canDecidePostpone(me: CurrentUser, ownerId: string) {
    const [rules, owner] = await Promise.all([this.rules.get(), this.repo.ownerAccounts(ownerId)]);
    return !!owner && ruleHas(rules.visit.postpone, { ownerUserId: owner.userId, ownerTlUserId: owner.teamLeader?.userId ?? null }, me);
  }

  /** «مين يشوف الـ Logs» from the lead's Logs tab (demo): whoever manages access picks the roles; audited under «access». */
  async setLogRoles(me: CurrentUser, input: LogRoles) {
    return { roles: await this.settings.set(me, "leadLogRoles", input.roles, "access") };
  }

  /**
   * The «Logs» tab (1.25): everything recorded on the lead — automatic lines, people's comments and the audit
   * trail — newest first, each tagged. Only the admin and the roles the admin picked; the lead must be in scope.
   */
  async logs(me: CurrentUser, id: string): Promise<LeadLogRow[]> {
    if (!canSeeLeadLogs(me.roles, (await this.settings.all()).leadLogRoles)) throw new ForbiddenException("الـ Logs للأدمن والأدوار اللي اختارها بس");
    const lead = await this.repo.detail(leadScope(me) as never, id);
    if (!lead) throw new NotFoundException(NO_LEAD);
    // 14.7: the comments hidden on a transfer stay hidden here too (their Activity lines and their audit entries)
    // Nancy 16/12: the Team Leader's comments stay off the salesperson's Logs too, with their audit lines
    const tlSide = seesTlComments(me.roles, me.grants.can("leads", "approve"), !!lead.assignedToId && lead.assignedToId === me.employeeId);
    lead.activities = lead.activities.filter((a) => commentVisible(a, lead.commentsFrom, me.roles) && (a.kind !== TL_COMMENT || tlSide));
    const audits = (await this.repo.auditFor(id)).filter((a) => (a.action !== TL_COMMENT || tlSide)
      && (a.entity !== "LeadActivity" || a.action !== "comment" || commentVisible({ kind: "comment", at: a.at }, lead.commentsFrom, me.roles)));
    const names = new Map((await this.repo.userNames([...new Set([...lead.activities.map((a) => a.byUserId), ...audits.map((a) => a.userId)].filter(isId))])).map((p) => [p.userId, p.name]));
    const by = (userId: string | null) => (userId ? { id: userId, name: names.get(userId) ?? "" } : null);
    const rows: LeadLogRow[] = [
      ...lead.activities.map((a) => ({ id: a.id, source: a.kind === "comment" || a.kind === TL_COMMENT ? "comment" as const : "auto" as const, text: a.text, by: by(a.byUserId), at: a.at.toISOString() })),
      ...audits.map((a) => ({ id: `audit-${a.id}`, source: "audit" as const, text: auditText(a), by: by(a.userId), at: a.at.toISOString() })),
    ];
    return rows.sort((x, y) => y.at.localeCompare(x.at));
  }

  /** A comment (or a call result) on the Activity tab. It is an action, so it stops the SLA clock (M-01: «من غير أي أكشن»). */
  async addComment(me: CurrentUser, id: string, input: AddComment) {
    await this.db.$transaction(async (tx) => {
      const lead = await this.repo.findInScope(leadScope(me) as never, id, tx);
      if (!lead) throw new NotFoundException(NO_LEAD);
      const activity = await this.repo.addActivity(tx, id, "comment", input.text, me.id);
      await this.acted(tx, me, id, activity.at);
      await this.audit.record({ module: "leads", entity: "LeadActivity", entityId: activity.id, action: "comment", userId: me.id, after: { leadId: id, text: input.text } }, tx);
    });
    return this.get(me, id);
  }

  /**
   * Nancy 16/12: a comment for the salesperson's Team Leader, from whoever moves leads. It isn't the salesperson's
   * action, so the SLA clock keeps running; the TL is told, the salesperson isn't and never sees it (seesTlComments).
   */
  async addTlComment(me: CurrentUser, id: string, input: TlComment) {
    if (!transfersLeads(me.roles, me.grants.can("leads", "approve"))) throw new ForbiddenException("الكومنت للتيم ليدر بيكتبه اللي بيحوّل الليدز بس");
    const lead = await this.db.$transaction(async (tx) => {
      const found = await this.repo.findInScope(leadScope(me) as never, id, tx);
      if (!found) throw new NotFoundException(NO_LEAD);
      await this.writeTlComment(tx, me, id, input.text);
      return found;
    });
    await this.tellTeamLeader(me, lead.assignedToId, lead.name, id, input.text);
    return this.get(me, id);
  }

  private async writeTlComment(tx: Prisma.TransactionClient, me: CurrentUser, id: string, text: string) {
    const activity = await this.repo.addActivity(tx, id, TL_COMMENT, text, me.id);
    await this.audit.record({ module: "leads", entity: "LeadActivity", entityId: activity.id, action: TL_COMMENT, userId: me.id, after: { leadId: id, text } }, tx);
  }

  /** The Team Leader of whoever holds the lead (not the one writing): «كومنت ليك على ليد …». */
  private async tellTeamLeader(me: CurrentUser, holderId: string | null, leadName: string, id: string, text: string) {
    const tl = holderId ? (await this.repo.ownerAccounts(holderId))?.teamLeader?.userId : null;
    if (tl && tl !== me.id) await this.notifications.notify({ event: "lead.tl_comment", text: `كومنت ليك على ${leadName}: ${text}`, link: `/leads?open=${id}`, to: [tl] });
  }

  /**
   * An action on the lead: stops the SLA clock (markActed) and, on a Draft lead sent to him (client 2/12 «الكولز»), counts
   * one call that day — once per lead per Cairo day, whatever more he writes on it.
   */
  private async acted(tx: Prisma.TransactionClient, me: CurrentUser, id: string, at: Date) {
    await this.repo.markActed(tx, id, at, me.employeeId);
    if (me.employeeId) await this.repo.draftCall(tx, id, me.employeeId, me.id, at, callOnceKey({ lead: id }, at));
  }

  /** «سجّل مكالمة» (demo): a call is an action, so it stops the SLA clock; the first one is kept for the 30-minute KPI. */
  async logCall(me: CurrentUser, id: string) {
    await this.db.$transaction(async (tx) => {
      const lead = await this.repo.findInScope(leadScope(me) as never, id, tx);
      if (!lead) throw new NotFoundException(NO_LEAD);
      const call = await this.repo.addCall(tx, id, me.id);
      await this.repo.addActivity(tx, id, "call", "مكالمة اتسجّلت", me.id);
      await this.repo.markActed(tx, id, call.at, me.employeeId);
      await this.repo.markFirstCall(tx, id, call.at);
      await this.audit.record({ module: "leads", entity: "LeadCall", entityId: call.id, action: "call", userId: me.id, after: { leadId: id } }, tx);
    });
    return this.get(me, id);
  }

  /**
   * The lead's «الوحدات» tab (2.12, M-03 3.2 · 7.1): the units that suit the client, narrowed by the answers kept on
   * the lead, with the ± tolerance from the settings (proposed ±20%, needs-client).
   */
  async recommendations(me: CurrentUser, id: string): Promise<Recommendations> {
    const lead = await this.repo.clientNeed(leadScope(me) as never, id);
    if (!lead) throw new NotFoundException(NO_LEAD);
    const settings = await this.settings.all();
    const answers = storedAnswers(lead.answers);
    const need = needOf(lead);
    // M-09: the units follow the inventory's field rules — a question on a hidden unit field isn't applied, its value is blank
    const units = me.fields.hidden("inventory");
    const [{ items, projects }, visited] = await Promise.all([this.inventory.recommend(need, shownAnswers(answers, units), settings.recommendTolerancePct), this.unitSteps.visitedUnitIds(id)]);
    return {
      tolerancePct: settings.recommendTolerancePct,
      client: hideClient({ type: lead.type, space: lead.space, condition: lead.condition, budget: lead.budget?.toFixed(2) ?? null, area: lead.area }, me.fields.hidden("leads")),
      answers, projects, paymentMethods: activeValues(settings.paymentPlans), items: visitedFirst(items.map((u) => hideRecommended(u, units)), visited),
    };
  }

  /** The narrowing answers are part of the lead (M-03 3.2: «إجاباتها تتسجّل على الليد»): saved and audited. */
  async setAnswers(me: CurrentUser, id: string, answers: RecommendAnswers): Promise<Recommendations> {
    await this.db.$transaction(async (tx) => {
      const lead = await this.repo.clientNeed(leadScope(me) as never, id, tx);
      if (!lead) throw new NotFoundException(NO_LEAD);
      const before = storedAnswers(lead.answers);
      await this.repo.setAnswers(tx, id, answers as Prisma.InputJsonValue);
      await this.audit.record({ module: "leads", entity: "Lead", entityId: id, action: "answers", userId: me.id, before, after: answers }, tx);
    });
    return this.recommendations(me, id);
  }

  /**
   * «ابعت للعميل وسجّل كومنت» (2.13, M-01 6.1 · M-03 6.1): the PDF «List of options» of the picked units, and a comment
   * on the lead with each unit's project and space. The PDF is made first, so a failed render records nothing; the
   * units are kept as the lead's suggested units. It is an action on the lead (stops the SLA clock).
   */
  async sendUnitList(me: CurrentUser, id: string, input: UnitListInput): Promise<{ name: string; pdf: Buffer }> {
    const lead = await this.repo.clientNeed(leadScope(me) as never, id);
    if (!lead) throw new NotFoundException(NO_LEAD);
    const found = await this.inventory.forClientList(input.unitIds);
    if (!found) throw new BadRequestException("فيه وحدة مش متاحة · اختار من الـ Recommendations");
    // a big divisible unit suggested in part (Q20) goes on the list with the client's space and its price for it
    const { recommendTolerancePct } = await this.settings.all();
    const need = needOf(lead);
    const parts = new Map((await this.inventory.recommend(need, {}, recommendTolerancePct)).items.filter((r) => r.split).map((r) => [r.id, r]));
    // M-09: a unit field hidden from the sender isn't on the client's list (nor in the comment it writes)
    const hidden = me.fields.hidden("inventory");
    const units = found.map((u) => { const p = parts.get(u.id); return p && need.space ? { ...u, space: need.space, splitOf: u.space, totalPrice: p.price } : u; })
      .map((u) => hideListUnit(u, hidden));
    const now = new Date();
    const pdf = await this.documents.pdf(unitListHtml(lead.name, units, now, hidden, me.name), now);
    await this.db.$transaction(async (tx) => {
      if (!(await this.repo.findInScope(leadScope(me) as never, id, tx))) throw new NotFoundException(NO_LEAD);
      const text = unitListLine(units, hidden);
      const activity = await this.repo.addActivity(tx, id, "comment", text, me.id);
      await this.acted(tx, me, id, activity.at);
      await this.repo.addSuggestedUnits(tx, id, units.map((u) => u.id), me.id);
      await this.unitSteps.addStep(tx, id, "list", units.map((u) => u.id), me.id); // 14.8: in the units log
      await this.audit.record({ module: "leads", entity: "LeadActivity", entityId: activity.id, action: "unit-list", userId: me.id,
        after: { leadId: id, unitIds: input.unitIds, text } }, tx);
    });
    return { name: `List of options · ${lead.name}.pdf`, pdf };
  }

  /** The person's calls in their KPI period (Telesales today, sales / TLs the last 7 days). */
  async myCalls(me: CurrentUser): Promise<MyCalls> {
    const goal = callGoal(me.roles);
    if (!goal) return { goal: null, count: 0 };
    const cal = await this.time.calendar(), now = new Date(), since = callPeriodStart(goal, now, cal);
    const count = await this.repo.countCalls(me.id, since);
    if (!me.roles.includes("telesales")) return { goal, count };
    // Telesales (client, 11 Nov): her own total for today and the «By Telesales» lead day
    const [written, telesalesLead] = await Promise.all([this.repo.dailyCalls(me.id, localDate(now, cal)), this.repo.telesalesLeadSince(me.id, TELESALES_CHANNEL, since)]);
    const entered = written?.count ?? null;
    return { goal, count, today: { entered, telesalesLead, counts: dayCalls({ entered, logged: count, telesalesLead }, goal.target) } };
  }

  /** «مكالماتي النهارده»: Telesales writes her day's total calls (today, or a day of the last week she forgot); audited. */
  async setDailyCalls(me: CurrentUser, input: DailyCallsInput): Promise<MyCalls> {
    if (!me.roles.includes("telesales")) throw new ForbiddenException("عدد المكالمات اليومي للـ Telesales بس");
    const cal = await this.time.calendar(), today = localDate(new Date(), cal);
    const day = input.day ?? today;
    const weekAgo = localDate(new Date(Date.now() - 7 * 24 * 60 * 60_000), cal);
    if (day > today) throw new BadRequestException("مينفعش تكتبي مكالمات يوم لسه مجاش");
    if (day < weekAgo) throw new BadRequestException("ممكن تكتبي مكالمات آخر 7 أيام بس");
    await this.db.$transaction(async (tx) => {
      const before = await tx.dailyCalls.findUnique({ where: { userId_day: { userId: me.id, day } } });
      const row = await tx.dailyCalls.upsert({ where: { userId_day: { userId: me.id, day } }, create: { userId: me.id, day, count: input.count }, update: { count: input.count } });
      await this.audit.record({ module: "leads", entity: "DailyCalls", entityId: row.id, action: before ? "update" : "create", userId: me.id, before: before ? { day, count: before.count } : null, after: { day, count: input.count } }, tx);
    });
    return this.myCalls(me);
  }

  /**
   * M-01 · Telesales' «اللي بعتيها» (client, 11 Nov — the requirements had «مبيفضلش ظاهر لها»): the leads she entered
   * that went to sales, today's or all, and the ones in No Answer now; never the salesperson's actions.
   */
  async sent(me: CurrentUser, q: SentLeadsQuery): Promise<SentLeads> {
    if (!me.roles.includes("telesales")) throw new ForbiddenException("الليدز اللي اتبعتت للـ Telesales بس");
    const mine: Prisma.LeadWhereInput = {
      createdById: me.id, ownedByTelesales: false, archivedAt: null,
      OR: [{ assignedToId: null }, ...(me.employeeId ? [{ assignedToId: { not: me.employeeId } }] : [{ assignedToId: { not: null } }])],
    };
    const today: Prisma.LeadWhereInput = { createdAt: { gte: dayStart(localDate(new Date())) } };
    const noAnswer: Prisma.LeadWhereInput = { stage: "NO_ANSWER" };
    const where: Prisma.LeadWhereInput = { AND: [mine, q.noAnswer ? noAnswer : q.range === "today" ? today : {}] };
    const [[rows, total], counts] = await Promise.all([
      this.repo.sent(where, q.page, q.pageSize),
      Promise.all([this.repo.count({ AND: [mine, today] }), this.repo.count(mine), this.repo.count({ AND: [mine, noAnswer] })]),
    ]);
    const names = await this.salespeopleNames(rows.map((r) => r.assignedToId));
    return {
      items: rows.map((r) => ({ id: r.id, code: r.code, name: r.name, phones: r.phones, area: r.area, type: r.type, to: r.assignedToId ? names.get(r.assignedToId) ?? null : null, sentAt: r.createdAt.toISOString(), noAnswer: sentNoAnswer(r.stage) })),
      total, page: q.page, pageSize: q.pageSize, counts: { today: counts[0], all: counts[1], noAnswer: counts[2] },
    };
  }

  private async salespeopleNames(ids: Array<string | null>) {
    return new Map((await this.repo.employeeNames([...new Set(ids.filter(isId))])).map((e) => [e.id, e.name]));
  }

  /** While the form is filled: is one of these mobiles already a lead? The id only if the person may open that lead. */
  async checkDuplicate(me: CurrentUser, q: DuplicateCheck): Promise<DuplicateCheckResult> {
    const dup = q.phones.length ? await this.repo.findByPhone(q.phones) : null;
    if (!dup) return { hit: null };
    const visible = await this.repo.findInScope(leadScope(me) as never, dup.id);
    return { hit: { code: dup.code, leadId: visible ? dup.id : null } };
  }

  /**
   * Create → duplicate check by phone (Q7: Operations decides) → route by area round-robin (Q1–Q3) → audit. `id`: the
   * new lead's id when the caller claimed something with it first (the Calls row's «حوّله ليد»).
   */
  async create(me: CurrentUser, typed: CreateLead, id?: string): Promise<CreatedLead> {
    const input = keepFixedCreate(typed, me.fields.fixed("leads")); // M-09: what the person may not set starts empty
    // «نوع الـ Channel» (22 Nov): one of the channel's types in the settings, or none
    const typeProblem = input.channelType ? channelTypeProblem((await this.settings.all()).channelTypes, input.channel, input.channelType) : null;
    if (typeProblem) throw new BadRequestException(typeProblem);
    const dup = input.phones.length ? await this.repo.findByPhone(input.phones) : null; // a «Safwat Deals» lead may have none (client 2/12)
    if (dup) {
      await this.duplicates.record(me, dup, input);
      throw new ConflictException(`العميل ده موجود (${dup.code}) · اتبعت للأوبريشن تقرر`); // demo wording
    }

    // choosing the salesperson by hand is Operations' (the screen hides the choice from a salesperson; the API refuses it too)
    if (input.assignToId) {
      if (me.grants.scope === "own") throw new BadRequestException("الليد اللي بتدخّله بيفضل معاك · التحويل للأوبريشن");
      if (!(await this.repo.routingPeople()).some((p) => p.id === input.assignToId)) throw new BadRequestException("اختار سيلز من القايمة");
      if (!transferTargetAllowed(me.grants.scope, me.teamIds, input.assignToId)) throw new ForbiddenException("التيم ليدر بيحوّل لحد من التيم بتاعه بس"); // 14.7
    }
    let lateDup: { id: string; code: string } | null = null;
    const created = await this.db.$transaction(async (tx) => {
      const router = new LeadRouter(await this.repo.lockRouting(tx)); // first: leads created at the same moment take their turns one after the other
      // again under the lock: two creates of the same mobile at the same moment would both pass the check above (Q7)
      lateDup = input.phones.length ? await this.repo.findByPhone(input.phones, undefined, tx) : null;
      if (lateDup) return null;
      const placement = placeNewLead(
        { employeeId: me.employeeId, isTelesales: me.roles.includes(TELESALES), ownScope: me.grants.scope === "own" },
        { assignToId: input.assignToId, keep: input.keep },
      );
      if (placement.kind === "hand") router.assignedByHand(placement.to);
      // the area's rotation in today's order (1.23), without anyone whose account was switched off since they were ticked (1.13) or who is on approved leave today (1.15, M-05 6.2)
      const assignedToId = placement.kind === "route" ? router.next(routeKey(input.area, lineOf(input.type)), await this.repo.areaPool(tx, input.area, input.type)) : placement.to;
      await this.repo.saveRouting(tx, router.snapshot());

      const [{ n }] = (await this.repo.nextCode(tx)) as [{ n: bigint }];
      // client 17/12: a broker's company is a brokerage — kept on the lead (brokerCompany), never the Companies sheet's
      const company = input.company && input.kind !== "broker" ? await this.companies.byName(tx, input.company) : null;
      const lead = await tx.lead.create({
        data: {
          ...(id ? { id } : {}),
          code: `L-${n}`, name: input.name, phones: input.phones, email: input.email ?? null, whatsappUsername: input.whatsappUsername || null, area: input.area, type: input.type, propertyType: input.propertyType ?? null, space: input.space ?? null,
          condition: input.condition ?? null, budget: input.budget ?? null, channel: input.channel,
          referrerName: needsReferrer(input.channel) ? input.referrerName ?? null : null, // client 17/12
          // client 17/12: a per-m² budget; whose the mobiles are on a broker's lead
          budgetUnit: input.budget && input.budgetUnit === "sqm" ? "sqm" : null, phoneOwner: input.kind === "broker" ? input.phoneOwner ?? null : null, channelType: input.channelType || null, campaignId: input.campaignId ?? null,
          assignedToId, assignedAt: assignedToId ? new Date() : null, createdById: me.id,
          ownedByTelesales: placement.kind === "telesales", // stops the SLA clock while it's with her (leadSla)
          kind: input.kind === "broker" ? "BROKER" : "CLIENT", selfEntered: placement.kind === "own", // 1.28 · KPI 11.15
          companyId: company?.id ?? null, brokerCompany: input.kind === "broker" ? input.company ?? null : null, note: input.note ?? null,
          clientId: await this.clients.fileOf(tx, input.phones), // M-10 2.3: a returning client's lead joins their file
        },
      });
      await this.repo.addArrival(tx, { leadId: lead.id, channel: lead.channel, campaignId: lead.campaignId, duplicate: false, byUserId: me.id });
      await this.repo.addActivity(tx, lead.id, "assign", await this.createdText(tx, me, placement, assignedToId), me.id);
      await this.audit.record({ module: "leads", entity: "Lead", entityId: lead.id, action: "create", userId: me.id, after: lead }, tx);
      // a company that isn't in the sheet (1.20, M-01 2.1 · 6.1): into the Companies sheet right here (client 14/12)
      // client 17/12: a broker's company is a brokerage, not a client company — it stays out of the Companies sheet
      const newCompany = input.company && !company && input.kind !== "broker" ? await this.companies.fromLead(tx, me, { id: lead.id, code: lead.code }, input.company, input.companyCategory) : null;
      if (newCompany?.companyId) await tx.lead.update({ where: { id: lead.id }, data: { companyId: newCompany.companyId } });
      const [to] = assignedToId ? await this.repo.employeeNames([assignedToId], tx) : [];
      return { id: lead.id, code: lead.code, ownedByTelesales: lead.ownedByTelesales, assignedTo: to ?? null, placement: placement.kind, name: lead.name, area: lead.area, newCompany: newCompany?.notify ? input.company ?? null : null };
    });
    if (!created) {
      await this.duplicates.record(me, lateDup!, input);
      throw new ConflictException(`العميل ده موجود (${lateDup!.code}) · اتبعت للأوبريشن تقرر`);
    }
    // «ليد جديد اتوزع» (1.29 rules, default: the salesperson and the Team Leaders): a lead that went to someone by
    // the rotation or by Operations' hand — not one Telesales keeps or a salesperson entered for themselves (demo)
    if (created.assignedTo && (created.placement === "route" || created.placement === "hand")) await this.notifyAssigned(created.id, created.name, created.area, created.assignedTo.id);
    if (created.newCompany) await this.companies.notifyNew(created.newCompany, created.code);
    return { id: created.id, code: created.code, ownedByTelesales: created.ownedByTelesales, assignedTo: created.assignedTo };
  }

  /**
   * The area's rotation as a new lead gets it, for the queues that route by it (New Lead 1.17, Draft 1.26): without
   * anyone switched off (1.13) or on approved leave today (1.15), in today's order (1.23). Inside the caller's transaction.
   */
  areaPool(tx: Prisma.TransactionClient, area: string, type?: string): Promise<string[]> {
    return this.repo.areaPool(tx, area, type);
  }

  /** The lead rules' «ليد جديد اتوزع» for one lead and the salesperson it went to. */
  async notifyAssigned(leadId: string, name: string, area: string, employeeId: string) {
    const [rules, owner] = await Promise.all([this.rules.get(), this.repo.ownerAccounts(employeeId)]);
    if (!owner) return;
    const to = ruleRecipients(rules.newLead, { ownerUserId: owner.userId, ownerTlUserId: owner.teamLeader?.userId ?? null });
    await this.notifications.notify({ event: "lead.assigned", text: `ليد جديد ${name} راح لـ ${owner.name} (${area})`, link: `/leads?open=${leadId}`, to, channels: [...rules.newLead.ch] });
  }

  /** M-09 2.2 · 7.1: how many open leads (not Done Deal / Not Interested / Cancellation) a leaver still holds. */
  openCount(employeeId: string) {
    return this.db.lead.count({ where: openOf(employeeId) });
  }

  /**
   * M-09 2.2 · 7.1: a leaver's open leads go to `toId` (Employee ids) inside the caller's transaction (the manager's
   * approval), with a fresh SLA clock as in «حوّله» (1.14); each lead's log says from whom (demo admin.js).
   */
  async handOver(tx: Prisma.TransactionClient, fromId: string, toId: string, byUserId: string): Promise<string[]> {
    const ids = (await tx.lead.findMany({ where: openOf(fromId), select: { id: true } })).map((l) => l.id);
    if (!ids.length) return ids;
    const [from] = await this.repo.employeeNames([fromId], tx);
    const now = new Date();
    // 14.7: the new holder starts without the leaver's comments, as on every other automatic move
    await tx.lead.updateMany({ where: { id: { in: ids } }, data: { assignedToId: toId, assignedAt: now, touched: false, firstActionAt: null, slaWarnedAt: null, commentsFrom: now } });
    for (const id of ids) {
      await this.repo.addActivity(tx, id, "assign", `اتنقل من ${from?.name ?? ""} (الحساب اتوقف)`, byUserId);
      // per lead, so «Assign from / Assign to» and the lead's Logs see the move (they read leads/Lead audit rows)
      await this.audit.record({ module: "leads", entity: "Lead", entityId: id, action: "handover", userId: byUserId, before: { assignedToId: fromId }, after: { assignedToId: toId } }, tx);
    }
    return ids;
  }

  /**
   * «اسحب الليد وحوّله» (1.14, M-01 Q2 · 4.1): the lead goes to the chosen salesperson with a fresh SLA clock, and
   * that salesperson skips their next turn in the rotation («يتحسبله كأنه أخد دوره»). Audited from whom to whom;
   * the new salesperson is told on the channels of the lead rules' «ليد جديد اتوزع».
   * 14.7: the Team Leader moves his team's leads, to his team only; the one it was taken from loses it (scope) and
   * isn't told where it went; the earlier comments are hidden from the new holder unless `showOldComments`.
   * `batch`: the bulk bar's action this lead came in, kept on the audit row (client 29/11 «Block leads» on the dashboard).
   */
  async assign(me: CurrentUser, id: string, input: AssignLead, batch?: string) {
    if (!transfersLeads(me.roles, me.grants.can("leads", "approve"))) throw new ForbiddenException("التحويل للأوبريشن ومدير المبيعات والإدارة والتيم ليدر بس");
    const to = (await this.repo.routingPeople()).find((p) => p.id === input.to);
    if (!to) throw new BadRequestException("اختار سيلز من القايمة");
    if (!transferTargetAllowed(me.grants.scope, me.teamIds, to.id)) throw new ForbiddenException("التيم ليدر بيحوّل لحد من التيم بتاعه بس"); // 14.7
    const moved = await this.db.$transaction(async (tx) => {
      const lead = await tx.lead.findFirst({ where: { AND: [leadScope(me) as never, { id, archivedAt: null }] }, select: { id: true, name: true, assignedToId: true, commentsFrom: true } });
      if (!lead) throw new NotFoundException(NO_LEAD);
      if (lead.assignedToId === to.id) throw new BadRequestException(`الليد مع ${to.name} بالفعل`);
      const [from] = lead.assignedToId ? await this.repo.employeeNames([lead.assignedToId], tx) : [];
      const router = new LeadRouter(await this.repo.lockRouting(tx));
      router.assignedByHand(to.id);
      await this.repo.saveRouting(tx, router.snapshot());
      const now = new Date();
      const commentsFrom = commentsFromAfterTransfer(lead.commentsFrom, input.showOldComments, now);
      await tx.lead.update({
        where: { id },
        // a fresh start with the new salesperson: the SLA counts from now (demo: assignedAt, touched, alerted)
        data: { assignedToId: to.id, assignedAt: now, ownedByTelesales: false, touched: false, firstActionAt: null, slaWarnedAt: null, draft: null, commentsFrom },
      });
      // handed out of a Draft tab this way too (1.26): that stay ends with this decision
      await tx.leadDraft.updateMany({ where: { leadId: id, decidedAt: null }, data: { decidedAt: new Date(), decidedById: me.id, decision: "hand", toId: to.id } });
      const text = from ? `اتسحب يدوي من ${from.name} واتحوّل لـ ${to.name}` : `اتحوّل يدوي لـ ${to.name}`;
      await this.repo.addActivity(tx, id, "assign", text, me.id);
      if (input.tlComment) await this.writeTlComment(tx, me, id, input.tlComment); // Nancy 16/12: for the new salesperson's TL
      await this.audit.record({ module: "leads", entity: "Lead", entityId: id, action: "reassign", userId: me.id,
        before: { assignedToId: lead.assignedToId, name: from?.name ?? null, commentsFrom: iso(lead.commentsFrom) }, after: { assignedToId: to.id, name: to.name, commentsFrom: iso(commentsFrom), ...(batch ? { batch } : {}) } }, tx);
      return { name: lead.name, from: from?.name ?? null };
    });
    const [rules, owner] = await Promise.all([this.rules.get(), this.repo.ownerAccounts(to.id)]);
    if (owner) {
      await this.notifications.notify({ event: "lead.assigned", text: moved.from ? `ليد ${moved.name} اتحوّلك من ${moved.from}` : `ليد ${moved.name} اتحوّلك`,
        link: `/leads?open=${id}`, to: [owner.userId], channels: [...rules.newLead.ch] });
    }
    if (input.tlComment) await this.tellTeamLeader(me, to.id, moved.name, id, input.tlComment);
    return this.get(me, id);
  }

  /**
   * «تعديل البيانات» (demo leads.js leadEdit · «leads: edit»): the lead's details, in the caller's scope. A mobile
   * added here that another lead already has is refused with that lead's code: the same number never becomes two
   * leads, and duplicates are Operations' call (M-01 Q7) — the same check as a new lead. A company that isn't in the
   * sheet goes the way it does from the new-lead form (1.20). Audited old → new, with a line in the Activity (demo).
   */
  async update(me: CurrentUser, id: string, typed: UpdateLead) {
    const saved = await this.db.$transaction(async (tx) => {
      const lead = await this.repo.editable(leadScope(me) as never, id, tx);
      if (!lead) throw new NotFoundException(NO_LEAD);
      // M-09: a field the person may not change (or that their form left out) keeps what the lead has
      const input = keepFixedUpdate(typed, { phones: lead.phones, email: lead.email, whatsappUsername: lead.whatsappUsername, area: lead.area, type: lead.type, propertyType: lead.propertyType, company: lead.company?.name ?? lead.brokerCompany ?? null, space: lead.space,
        condition: lead.condition, budget: lead.budget?.toFixed(2) ?? null, budgetUnit: lead.budgetUnit, phoneOwner: lead.phoneOwner, note: lead.note }, me.fields.fixed("leads"));
      // only «Safwat Deals» (client 2/12) or a lead with a WhatsApp username (client 10/12) goes without
      if (!input.phones.length && leadNeedsPhone(lead.channel, input.whatsappUsername)) throw new BadRequestException("اكتب رقم موبايل أو يوزر نيم الواتساب");
      const added = input.phones.filter((p) => !lead.phones.includes(p));
      if (added.length) await this.repo.lockRouting(tx); // the lock new leads take: a create of the same mobile can't slip in between (Q7)
      const dup = added.length ? await this.repo.findByPhone(added, id, tx) : null;
      if (dup) throw new ConflictException(`الرقم ده موجود في ليد تاني (${dup.code}) · العميل ده مكرر والأوبريشن هي اللي تقرر`);
      const company = input.company || null;
      const before = { name: lead.name, kind: lead.kind === "BROKER" ? "broker" : "client", company: lead.company?.name ?? lead.brokerCompany ?? null, phones: lead.phones, email: lead.email, whatsappUsername: lead.whatsappUsername, area: lead.area,
        type: lead.type, propertyType: lead.propertyType, space: lead.space, condition: lead.condition, budget: lead.budget?.toFixed(2) ?? null, budgetUnit: lead.budgetUnit, phoneOwner: lead.phoneOwner, note: lead.note };
      const after = { name: input.name, kind: input.kind, company, phones: input.phones, email: input.email || null, whatsappUsername: input.whatsappUsername || null, area: input.area, type: input.type, propertyType: input.propertyType ?? null, space: input.space ?? null,
        condition: input.condition || null, budget: input.budget ? toDecimal(fromDecimal(input.budget)) : null,
        budgetUnit: input.budget && input.budgetUnit === "sqm" ? "sqm" : null, phoneOwner: input.kind === "broker" ? input.phoneOwner ?? null : null, note: input.note || null };
      const diff = changes(before, after);
      if (!diff) return null;
      const broker = after.kind === "broker";
      const inSheet = company && !broker ? await this.companies.byName(tx, company) : null;
      // a broker's company stays on the lead; turning the lead into a client's moves it to the sheet (and back)
      const companyChanged = "company" in diff.after || "kind" in diff.after;
      await this.repo.updateLead(tx, id, {
        name: after.name, kind: after.kind === "broker" ? "BROKER" : "CLIENT", phones: after.phones, email: after.email, whatsappUsername: after.whatsappUsername, area: after.area, type: after.type,
        propertyType: after.propertyType, space: after.space, condition: after.condition, budget: after.budget, budgetUnit: after.budgetUnit, phoneOwner: after.phoneOwner, note: after.note, ...(companyChanged ? { companyId: inSheet?.id ?? null, brokerCompany: broker ? company : null } : {}),
      });
      if (companyChanged) await this.companies.dropRequests(tx, id);
      const newCompany = companyChanged && company && !inSheet && !broker ? await this.companies.fromLead(tx, me, { id, code: lead.code }, company, undefined) : null;
      if (newCompany?.companyId) await this.repo.updateLead(tx, id, { companyId: newCompany.companyId });
      await this.repo.addActivity(tx, id, "edit", "اتعدّلت بيانات الليد", me.id); // a system line (Logs), not a comment
      await this.audit.record({ module: "leads", entity: "Lead", entityId: id, action: "update", userId: me.id, ...diff }, tx);
      return newCompany?.notify ? { company: company!, code: lead.code } : null;
    });
    if (saved) await this.companies.notifyNew(saved.company, saved.code);
    return this.get(me, id);
  }

  /**
   * The drawer's «أرشفة» (client 2/12): asks where — «Draft Admin» or «Taken back» — and the lead leaves its
   * salesperson for that tab, the way Not Interested reaches the Draft Admin (1.27) and the idle job the Taken back
   * (1.26): a LeadDraft row, a Logs line, audited, the tab's notify rule told. Then the tab's people decide (DraftsService).
   */
  /**
   * Client 14/12 «حوّلها لليدز بتاعتي»: a lead sent to him from the Taken back leaves his «Draft leads» (lead.draft
   * «calls») for his own leads; the Taken back's record keeps when (the Draft leads' history). Audited.
   */
  async leaveCallsDraft(me: CurrentUser, id: string) {
    await this.db.$transaction(async (tx) => {
      const now = new Date();
      const moved = await tx.lead.updateMany({ where: { id, draft: "calls", assignedToId: me.employeeId ?? "", archivedAt: null }, data: { draft: null, assignedAt: now, slaWarnedAt: null } });
      if (!moved.count) throw new NotFoundException("الليد ده مش في الـ Draft leads بتاعتك");
      await tx.leadDraft.updateMany({ where: { leadId: id, toId: me.employeeId!, movedAt: null, decidedAt: { not: null } }, data: { movedAt: now } });
      await this.repo.addActivity(tx, id, "assign", "اتحوّل من الـ Draft leads لليدز بتاعته", me.id);
      await this.audit.record({ module: "leads", entity: "Lead", entityId: id, action: "update", userId: me.id, before: { draft: "calls" }, after: { draft: null, movedAt: now.toISOString() } }, tx);
    });
  }

  async toDraft(me: CurrentUser, id: string, kind: DraftKind) {
    const rules = await this.rules.get();
    const tab = kind === "admin" ? "الـ Draft Admin" : "الـ Taken back";
    const lead = await this.db.$transaction(async (tx) => {
      const l = await tx.lead.findFirst({ where: { AND: [leadScope(me) as never, { id, archivedAt: null }] }, select: { id: true, code: true, name: true, stage: true, assignedToId: true, draft: true } });
      if (!l) throw new NotFoundException(NO_LEAD);
      // as «امسح»: its deal and client file hang on it, and from the Draft Admin it would come back Fresh («رجع Fresh»)
      if (l.stage === "DONE_DEAL") throw new BadRequestException("الليد ده عليه Done Deal · مايتأرشفش");
      // claimed on draft null: a second press (or the idle job meanwhile) can't make two LeadDraft rows
      if (l.draft || !(await tx.lead.updateMany({ where: { id, draft: null, archivedAt: null, stage: { not: "DONE_DEAL" } }, data: { draft: kind, assignedToId: null, ownedByTelesales: false } })).count) {
        throw new ConflictException("الليد ده في الـ Draft بالفعل");
      }
      await tx.leadDraft.create({ data: { leadId: id, kind, fromId: l.assignedToId, stage: l.stage } });
      await this.repo.addActivity(tx, id, "assign", `${me.name} حوّله لـ ${tab}`, me.id);
      await this.audit.record({ module: "leads", entity: "Lead", entityId: id, action: "to-draft", userId: me.id,
        before: { assignedToId: l.assignedToId, draft: null }, after: { assignedToId: null, draft: kind } }, tx);
      return l;
    });
    const owner = lead.assignedToId ? await this.repo.ownerAccounts(lead.assignedToId) : null;
    const notify = kind === "admin" ? rules.draftAdmin.notify : rules.draft.notify;
    await this.notifications.notify({ event: kind === "admin" ? "lead.draft_admin" : "lead.assigned", text: `${lead.name} (${lead.code}) اتنقل لـ ${tab} بإيد ${me.name}`,
      link: `/leads?open=${lead.id}`, to: ruleRecipients(notify, { ownerUserId: owner?.userId ?? null, ownerTlUserId: owner?.teamLeader?.userId ?? null }), channels: [...notify.ch] });
    return { id, draft: kind };
  }

  /**
   * The list's bulk bar (demo shell.js bulkApply): each picked lead goes through the same use case as one lead —
   * «حوّل لسيلز…» is «اسحب الليد وحوّله» (1.14: «leads: approve», that salesperson's next turn is used up, Q2) and
   * «غيّر المرحلة…» is the stage change — so each one is checked against the caller's scope and audited on its own.
   * A lead already with that salesperson / in that stage is left as it is (demo). What failed is reported, not hidden.
   */
  async batch(me: CurrentUser, input: LeadBatch): Promise<LeadBatchResult> {
    // the same people as «حوّله» on one lead (14.7: the Team Leader too); assign() checks his team for each lead
    if (input.to && !transfersLeads(me.roles, me.grants.can("leads", "approve"))) throw new ForbiddenException("التحويل للأوبريشن ومدير المبيعات والإدارة والتيم ليدر بس");
    const now = await this.repo.batchState(leadScope(me) as never, input.ids);
    const batch = randomUUID(); // one id on every lead moved by this action: the dashboard's «Block leads» (client 29/11)
    return this.eachLead(input.ids, async (id) => {
      const lead = now.get(id);
      if (!lead) throw new NotFoundException(NO_LEAD);
      if (input.to && lead.assignedToId !== input.to) await this.assign(me, id, { to: input.to, showOldComments: false }, batch);
      if (input.stage && STAGE_LABEL.get(lead.stage) !== input.stage) await this.changeStage(me, id, { stage: input.stage });
    });
  }

  /**
   * «أرشفة» on the picked leads: each one as the drawer's «أرشفة» (client 2/12) — to the Draft Admin or the Taken back,
   * audited on its own; one already in a Draft is reported, not moved twice.
   */
  batchArchive(me: CurrentUser, ids: string[], to: DraftKind): Promise<LeadBatchResult> {
    return this.eachLead(ids, (id) => this.toDraft(me, id, to));
  }

  /**
   * Client 14/12 «Bulk Edit»: the fields picked go to every ticked lead; the rest of each lead stays its own. Each one
   * goes through «تعديل البيانات» itself (scope, M-09 fixed fields, a duplicate mobile, the company sheet, audit).
   */
  async batchEdit(me: CurrentUser, ids: string[], fields: LeadBulkFields): Promise<LeadBatchResult> {
    const { channel, channelType, campaignId, ...rest } = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) as LeadBulkFields;
    // the Channel (client 14/12): as a new lead takes it — one of the settings' channels, its own type and campaign
    if (channel) {
      if (me.fields.fixed("leads").has("channel")) throw new ForbiddenException("الـ Channel مقفول على دورك");
      const settings = await this.settings.all();
      if (!activeValues(settings.channels).includes(channel)) throw new BadRequestException("الـ Channel ده مش في الإعدادات");
      const typeProblem = channelTypeProblem(settings.channelTypes, channel, channelType);
      if (typeProblem) throw new BadRequestException(typeProblem);
      if (campaignId && !(await this.db.campaign.findFirst({ where: { id: campaignId, channel, archivedAt: null }, select: { id: true } }))) throw new BadRequestException("الحملة دي مش من الـ Channel ده");
    }
    const others = Object.keys(rest).length > 0;
    return this.eachLead(ids, async (id) => {
      const l = await this.db.$transaction((tx) => this.repo.editable(leadScope(me) as never, id, tx));
      if (!l) throw new NotFoundException(NO_LEAD);
      if (others) {
        const own: UpdateLead = {
          name: l.name, kind: l.kind === "BROKER" ? "broker" : "client", phones: l.phones, area: l.area, type: l.type as UpdateLead["type"],
          ...(l.company ? { company: l.company.name } : {}), ...(l.email ? { email: l.email } : {}), ...(l.whatsappUsername ? { whatsappUsername: l.whatsappUsername } : {}),
          ...(l.propertyType ? { propertyType: l.propertyType as NonNullable<UpdateLead["propertyType"]> } : {}), ...(l.space != null ? { space: l.space } : {}),
          ...(l.condition ? { condition: l.condition } : {}), ...(l.budget ? { budget: l.budget.toFixed(2) } : {}), ...(l.note ? { note: l.note } : {}),
          ...(l.budgetUnit === "sqm" ? { budgetUnit: "sqm" as const } : {}), ...(l.phoneOwner === "broker" || l.phoneOwner === "client" ? { phoneOwner: l.phoneOwner } : {}),
        };
        await this.update(me, id, { ...own, ...rest });
      }
      // a new Channel takes its own type and campaign (or none): the old ones belonged to the old Channel
      if (channel) await this.db.$transaction(async (tx) => {
        const before = await tx.lead.findUniqueOrThrow({ where: { id }, select: { channel: true, channelType: true, campaignId: true } });
        const after = { channel, channelType: channelType || null, campaignId: campaignId ?? null };
        const diff = changes(before, after);
        if (!diff) return;
        await tx.lead.update({ where: { id }, data: after });
        await this.repo.addActivity(tx, id, "edit", `الـ Channel اتغيّر لـ ${channel}`, me.id);
        await this.audit.record({ module: "leads", entity: "Lead", entityId: id, action: "update", userId: me.id, ...diff }, tx);
      });
    });
  }

  /**
   * Client 14/12 «امسح»: the lead goes to the Trash (archivedAt) — off every list, tab, count and search, nothing lost —
   * until «رجّع». A lead with a Done Deal stays (its deal and client file hang on it). Audited, a Logs line.
   */
  batchDelete(me: CurrentUser, ids: string[]): Promise<LeadBatchResult> {
    return this.eachLead(ids, (id) => this.db.$transaction(async (tx) => {
      const l = await tx.lead.findFirst({ where: { AND: [leadScope(me) as never, { id, archivedAt: null }] }, select: { id: true, code: true, stage: true } });
      if (!l) throw new NotFoundException(NO_LEAD);
      if (l.stage === "DONE_DEAL") throw new BadRequestException("الليد ده عليه Done Deal · مايتمسحش");
      const at = new Date();
      await tx.lead.update({ where: { id }, data: { archivedAt: at } });
      await this.repo.addActivity(tx, id, "edit", "الليد اتمسح (في الـ Trash)", me.id);
      await this.audit.record({ module: "leads", entity: "Lead", entityId: id, action: "delete", userId: me.id, before: { archivedAt: null }, after: { archivedAt: at.toISOString() } }, tx);
    }));
  }

  /** Client 14/12 · the Trash: the deleted leads the person may see, the last deleted first. */
  async trash(me: CurrentUser): Promise<TrashLeadView[]> {
    const rows = await this.db.lead.findMany({ where: { AND: [leadScope(me) as never, { archivedAt: { not: null } }] }, orderBy: { archivedAt: "desc" }, take: 500,
      select: { id: true, code: true, name: true, stage: true, area: true, type: true, assignedToId: true, archivedAt: true } });
    const names = new Map((await this.db.employee.findMany({ where: { id: { in: rows.map((r) => r.assignedToId).filter((x): x is string => !!x) } }, select: { id: true, name: true } })).map((e) => [e.id, e.name]));
    return rows.map((r) => ({ id: r.id, code: r.code, name: r.name, stage: stageLabel(stageOf(r.stage)), area: r.area, type: r.type,
      assignedTo: r.assignedToId ? names.get(r.assignedToId) ?? null : null, deletedAt: r.archivedAt!.toISOString() }));
  }

  /** Client 14/12 «رجّع»: back where it was (its salesperson, stage, history); not when a live lead took its number meanwhile (Q7). */
  restore(me: CurrentUser, ids: string[]): Promise<LeadBatchResult> {
    return this.eachLead(ids, (id) => this.db.$transaction(async (tx) => {
      const l = await tx.lead.findFirst({ where: { AND: [leadScope(me) as never, { id, archivedAt: { not: null } }] }, select: { id: true, phones: true, archivedAt: true } });
      if (!l) throw new NotFoundException("الليد مش في الـ Trash");
      await this.repo.lockRouting(tx);
      const dup = l.phones.length ? await this.repo.findByPhone(l.phones, id, tx) : null;
      if (dup) throw new ConflictException(`فيه ليد تاني شغال بنفس الرقم (${dup.code}) · مايرجعش`);
      await tx.lead.update({ where: { id }, data: { archivedAt: null } });
      await this.repo.addActivity(tx, id, "edit", "الليد رجع من الـ Trash", me.id);
      await this.audit.record({ module: "leads", entity: "Lead", entityId: id, action: "restore", userId: me.id, before: { archivedAt: l.archivedAt!.toISOString() }, after: { archivedAt: null } }, tx);
    }));
  }

  private async eachLead(ids: string[], fn: (id: string) => Promise<unknown>): Promise<LeadBatchResult> {
    const failed: LeadBatchResult["failed"] = [];
    for (const id of [...new Set(ids)]) {
      try { await fn(id); } catch (e) { failed.push({ id, error: e instanceof Error ? e.message : "حصل خطأ" }); }
    }
    return { done: new Set(ids).size - failed.length, failed };
  }

  /**
   * «تصدير الليدز» (M-12: «أي جدول في السيستم يتصدّر Excel»; demo U.exportBtn behind «leads: export»): the list as it
   * is filtered, in the caller's scope, with the demo's columns. Audited (who exported what).
   */
  async exportRows(me: CurrentUser, f: LeadFilters) {
    const hidden = me.fields.hidden("leads");
    const rows = (await this.repo.exportRows(leadScope(me) as never, await this.query(f, hidden), EXPORT_LIMIT)).map((r) => ({ ...r, ...hiddenExport(r, hidden) }));
    const names = await this.salespeopleNames(rows.map((r) => r.assignedToId));
    await this.audit.record({ module: "leads", entity: "Lead", entityId: "export", action: "export", userId: me.id,
      after: { rows: rows.length, filters: Object.fromEntries(Object.entries(f).filter(([k, v]) => v !== undefined && k !== "page" && k !== "pageSize")) } });
    return rows.map((r) => ({
      code: r.code, name: r.name, company: r.company?.name ?? "", phones: r.phones.join(" / "), email: r.email ?? "", area: r.area, type: r.type, propertyType: r.propertyType ?? "", space: r.space,
      budget: r.budget?.toFixed(2) ?? "", channel: r.channel, channelType: r.channelType ?? "", campaign: r.campaign?.name ?? "", sales: r.assignedToId ? names.get(r.assignedToId) ?? "" : "",
      stage: stageLabel(STAGE_LABEL.get(r.stage) ?? r.stage), qualified: r.qualified ? "Yes" : "No", createdAt: r.createdAt, // client 2/12: Visit reads Showing
    }));
  }

  /**
   * Stage change: Qualified is sticky (isQualifiedAfter), the SLA clock stops on the first action. No Answer records
   * who marked it and when: the No Answer job moves it 24 hours later, only if it was the salesperson's own mark (1.17).
   */
  async changeStage(me: CurrentUser, id: string, input: ChangeStage): Promise<LeadDetail | StageMovedAway> {
    const rules = await this.rules.get();
    const moved = await this.db.$transaction(async (tx) => {
      const lead = await tx.lead.findFirst({ where: { AND: [leadScope(me) as never, { id, archivedAt: null }] } }); // an archived lead has left every list
      if (!lead) throw new NotFoundException(NO_LEAD);
      const noAnswer = input.stage === "No Answer";
      // 1.27: Not Interested / Cancellation leaves whoever had it for the Draft Admin, where Operations decides
      const toAdmin = goesToDraftAdmin(input.stage, rules, lead);
      // the reason belongs to a Cancellation only: a lead that moves on doesn't stay under the «سبب الإلغاء» filter
      const cancelReason = input.stage === "Cancellation" ? input.reason ?? lead.cancelReason : null;
      const activity = await this.repo.addActivity(tx, id, "stage", `المرحلة بقت ${stageLabel(input.stage)}${input.reason ? ` · السبب: ${input.reason}` : ""}${input.note ? ` · ${input.note}` : ""}`, me.id);
      // the Cancellation modal's «تعليق» is read on the Activity tab like any comment (the stage line is a system line)
      if (input.note) await this.repo.addActivity(tx, id, "comment", input.note, me.id);
      await this.acted(tx, me, id, activity.at); // before the lead may leave the salesperson for the Draft Admin
      const next = await tx.lead.update({
        where: { id },
        data: { stage: toDb(input.stage), qualified: isQualifiedAfter(lead.qualified, input.stage), cancelReason,
          ...(noAnswer ? { noAnswerCount: { increment: 1 }, naMarkedAt: new Date(), naMarkedById: me.employeeId, naRemindedAt: null } : {}),
          ...(toAdmin ? { draft: "admin", assignedToId: null, ownedByTelesales: false } : {}) },
        select: { id: true, code: true, name: true, stage: true },
      });
      const reasonChanged = cancelReason !== lead.cancelReason;
      await this.audit.record({ module: "leads", entity: "Lead", entityId: id, action: "stage", userId: me.id,
        before: { stage: lead.stage, ...(reasonChanged ? { cancelReason: lead.cancelReason } : {}), ...(toAdmin ? { assignedToId: lead.assignedToId } : {}) },
        after: { stage: next.stage, ...(reasonChanged ? { cancelReason } : {}), ...(toAdmin ? { assignedToId: null, draft: "admin" } : {}) } }, tx);
      if (input.stage === "Done Deal") await this.clientFile(tx, me, id);
      if (toAdmin) await tx.leadDraft.create({ data: { leadId: id, kind: "admin", fromId: lead.assignedToId, stage: toDb(input.stage) } });
      return { next, toAdmin, from: lead.assignedToId };
    });
    if (moved.toAdmin) await this.notifyDraftAdmin(moved.next, input.stage, moved.from, rules);
    // M-09: never the raw row (hidden fields). A lead that just left the caller for the Draft Admin isn't theirs to open any more.
    if (moved.toAdmin && !(await this.repo.findInScope(leadScope(me) as never, id))) return { id, stage: input.stage, toDraftAdmin: true };
    return this.get(me, id);
  }

  /** Demo: «… بقى Not Interested عند فلان · راح الـ Draft Admin», to the people of draftAdmin.notify (1.27). */
  private async notifyDraftAdmin(lead: { id: string; code: string; name: string }, stage: string, fromId: string | null, rules: LeadRules) {
    const owner = fromId ? await this.repo.ownerAccounts(fromId) : null;
    const to = ruleRecipients(rules.draftAdmin.notify, { ownerUserId: owner?.userId ?? null, ownerTlUserId: owner?.teamLeader?.userId ?? null });
    await this.notifications.notify({ event: "lead.draft_admin", text: `${lead.name} (${lead.code}) بقى ${stageLabel(stage)} عند ${owner?.name ?? "—"} · راح الـ Draft Admin`,
      link: `/leads?open=${lead.id}`, to, channels: [...rules.draftAdmin.notify.ch] });
  }

  /** «سجّل صفقة» (M-02 2.1 step 1): the caller's leads that were ever Interested; one of them when `id` is given. */
  dealLeads(me: CurrentUser, id?: string) {
    return this.repo.dealLeads(leadScope(me) as never, ownedBy(me, "fromId") as never, id);
  }

  /**
   * A deal on a lead in the Draft brings it back to the salesperson it was pulled from (demo deals.js «رجع من الـ Draft
   * لـ … بصفقة …»), in the deal's own transaction: the stay ends with decision «deal». Claimed on draft = "draft", so a
   * decision by Operations at the same moment can't also apply.
   */
  async backFromDraft(tx: Prisma.TransactionClient, me: CurrentUser, lead: { id: string; drafts: Array<{ id: string; fromId: string | null }> }, dealCode: string) {
    const stay = lead.drafts[0];
    if (!stay?.fromId) return null;
    const now = new Date();
    const moved = await tx.lead.updateMany({ where: { id: lead.id, draft: "draft" }, data: { draft: null, assignedToId: stay.fromId, assignedAt: now, slaWarnedAt: null } });
    if (!moved.count) throw new ConflictException("الليد ده اتحرّك من الـ Taken back دلوقتي · جرّب تاني");
    await tx.leadDraft.update({ where: { id: stay.id }, data: { decidedAt: now, decidedById: me.id, decision: "deal", toId: stay.fromId } });
    const [from] = await this.repo.employeeNames([stay.fromId], tx);
    await this.repo.addActivity(tx, lead.id, "assign", `رجع من الـ Taken back لـ ${from?.name ?? "—"} بصفقة ${dealCode}`, me.id);
    await this.audit.record({ module: "leads", entity: "Lead", entityId: lead.id, action: "draft-route", userId: me.id,
      before: { draft: "draft", assignedToId: null, from: stay.fromId }, after: { draft: null, assignedToId: stay.fromId, decision: "deal", deal: dealCode } }, tx);
    return { fromId: stay.fromId, fromName: from?.name ?? "—" };
  }

  /** Demo: «فلان فتح صفقة D-… على … من الـ Draft · الليد رجعله», to the people of draft.notify (1.26). */
  async notifyBackFromDraft(lead: { id: string; name: string }, back: { fromId: string; fromName: string }, dealCode: string) {
    const rules = await this.rules.get();
    const owner = await this.repo.ownerAccounts(back.fromId);
    const to = ruleRecipients(rules.draft.notify, { ownerUserId: owner?.userId ?? null, ownerTlUserId: owner?.teamLeader?.userId ?? null });
    await this.notifications.notify({ event: "lead.assigned", text: `${back.fromName} فتح صفقة ${dealCode} على ${lead.name} من الـ Taken back · الليد رجعله`,
      link: `/leads?open=${lead.id}`, to, channels: [...rules.draft.notify.ch] });
  }

  /** A deal was registered on the lead (M-02): it moves to Done Deal in the deal's own transaction, with a line in its Activity. */
  async markDoneDeal(tx: Prisma.TransactionClient, me: CurrentUser, lead: { id: string; stage: string; qualified: boolean }, text: string) {
    await this.repo.addActivity(tx, lead.id, "stage", text, me.id);
    if (lead.stage !== toDb("Done Deal")) await this.moveStage(tx, me, lead.id, lead, "Done Deal");
    await this.clientFile(tx, me, lead.id);
  }

  /** M-10 2.1: the client's file is made (or found by number) with the Done Deal, in the same transaction. */
  private async clientFile(tx: Prisma.TransactionClient, me: CurrentUser, id: string) {
    const lead = await tx.lead.findUniqueOrThrow({ where: { id }, select: { name: true, phones: true, company: { select: { name: true } } } });
    await this.clients.joinAsClient(tx, me.id, { id, name: lead.name, phones: lead.phones, company: lead.company?.name ?? null });
  }

  /** The Visit form's unit search (1.9): through the inventory's own rule of what a salesperson may see. */
  async visitUnits(me: CurrentUser, q: VisitUnitQuery) {
    const noSpace = me.fields.hidden("inventory").has("space"); // M-09: the inventory's hidden field stays hidden here too
    // a hidden space isn't searched by its range either
    return (await this.inventory.forVisit(q.q, noSpace ? {} : { min: q.spaceMin, max: q.spaceMax })).map((u) => (noSpace ? { ...u, space: 0 } : u));
  }

  /**
   * «Visit / Meeting جديدة» (1.9, M-01 3.3): the time, units from the inventory and spaces not in the sheet. It is an
   * action on the lead (stops the SLA clock) and moves it to Visit / Meeting, forward only (visitStage · 14.5).
   */
  async addVisit(me: CurrentUser, id: string, input: VisitInput) {
    const units = await this.visitUnitCodes(input.unitIds, []);
    await this.db.$transaction(async (tx) => {
      const lead = await tx.lead.findFirst({ where: { AND: [leadScope(me) as never, { id, archivedAt: null }] }, select: { stage: true, qualified: true } });
      if (!lead) throw new NotFoundException(NO_LEAD);
      const at = new Date(input.at);
      const visit = await this.repo.addVisit(tx, id, { kind: input.kind.toLowerCase(), at, extra: input.extra ?? null, unitIds: input.unitIds }, me.id);
      const activity = await this.repo.addActivity(tx, id, input.kind === "Meeting" ? "meeting" : "visit", visitText(input, at, units, true), me.id);
      await this.acted(tx, me, id, activity.at);
      await this.audit.record({ module: "leads", entity: "LeadVisit", entityId: visit.id, action: "create", userId: me.id,
        after: { leadId: id, kind: input.kind, at: input.at, unitIds: input.unitIds, extra: input.extra ?? null } }, tx);
      await this.moveStage(tx, me, id, lead, visitStage(stageOf(lead.stage), input.kind));
    });
    return this.get(me, id);
  }

  /** «تعديل» (demo): while the Visit isn't marked yet. A new time brings a new Alarm. */
  async editVisit(me: CurrentUser, id: string, visitId: string, input: VisitInput) {
    await this.db.$transaction(async (tx) => {
      if (!(await this.repo.findInScope(leadScope(me) as never, id, tx))) throw new NotFoundException(NO_LEAD);
      const before = await this.repo.findVisit(tx, id, visitId);
      if (!before) throw new NotFoundException(NO_VISIT);
      const at = new Date(input.at);
      // 14.10: after Done / معملتهاش the units can still change (one postponed, one not visited); the time and kind were counted (Showings, attendance)
      if (before.outcome && (at.getTime() !== before.at.getTime() || kindOf(before.kind) !== input.kind)) throw new BadRequestException("الميعاد اتعلّم خلاص · تقدر تعدّل الوحدات بس");
      const kept = before.units.map((u) => u.unitId);
      const units = await this.visitUnitCodes(input.unitIds, kept);
      await this.repo.updateVisit(tx, visitId, { kind: input.kind.toLowerCase(), at, extra: input.extra ?? null, unitIds: input.unitIds }, at.getTime() !== before.at.getTime());
      await this.repo.addActivity(tx, id, input.kind === "Meeting" ? "meeting" : "visit", `اتعدّل الـ ${visitText(input, at, units)}`, me.id);
      await this.audit.record({ module: "leads", entity: "LeadVisit", entityId: visitId, action: "update", userId: me.id,
        before: { leadId: id, kind: kindOf(before.kind), at: before.at.toISOString(), unitIds: kept, extra: before.extra },
        after: { leadId: id, kind: input.kind, at: input.at, unitIds: input.unitIds, extra: input.extra ?? null } }, tx);
    });
    return this.get(me, id);
  }

  /**
   * «Done» moves the lead to Visit / Meeting (forward only) and counts in the salesperson's activity (KPI Showings);
   * «معملتهاش» shows for HR (M-05 Q28) and tells whom «قواعد الليدز» names (visit.notDone, default the HR).
   */
  async markVisit(me: CurrentUser, id: string, visitId: string, input: VisitOutcome) {
    const marked = await this.db.$transaction(async (tx) => {
      const lead = await tx.lead.findFirst({ where: { AND: [leadScope(me) as never, { id, archivedAt: null }] }, select: { name: true, stage: true, qualified: true, assignedToId: true } });
      if (!lead) throw new NotFoundException(NO_LEAD);
      const visit = await this.repo.findVisit(tx, id, visitId);
      if (!visit) throw new NotFoundException(NO_VISIT);
      if (visit.postponeStatus === "pending" || visit.postponeStatus === "approved") throw new BadRequestException("الميعاد ده عليه تأجيل");
      if (!(await this.repo.markVisit(tx, visitId, input.outcome)).count) throw new BadRequestException("الميعاد اتعلّم خلاص");
      if (lead.assignedToId) await this.attendance.refreshDay(lead.assignedToId, visit.at, tx); // 7.3: Done = the day starts at the Visit
      const kind = kindOf(visit.kind);
      // 14.10: Done is a Showing, written the way the salesperson says it: «نزلت معاه على …»
      const named = await this.inventory.labels(visit.units.map((u) => u.unitId)); // client 10/12: project · space, not codes
      const codes = visit.units.map((u) => named.get(u.unitId)).filter((x): x is string => !!x);
      const shown = [...codes, ...(visit.extra ? [visit.extra] : [])].join("، ");
      await this.repo.addActivity(tx, id, kind === "Meeting" ? "meeting" : "visit",
        input.outcome === "done" ? `${stageLabel(kind)} Done · نزلت معاه على ${shown || "—"} · اتحسبت Showing` : `الـ ${stageLabel(kind)} اتعلّمت إنها محصلتش`, me.id);
      await this.audit.record({ module: "leads", entity: "LeadVisit", entityId: visitId, action: input.outcome === "done" ? "done" : "not-done", userId: me.id,
        before: { leadId: id, outcome: null }, after: { leadId: id, outcome: input.outcome } }, tx);
      if (input.outcome === "done") await this.moveStage(tx, me, id, lead, visitStage(stageOf(lead.stage), kind));
      return { kind, at: visit.at, name: lead.name, ownerId: lead.assignedToId };
    });
    if (input.outcome === "not_done" && marked.ownerId) {
      const [rules, owner] = await Promise.all([this.rules.get(), this.repo.ownerAccounts(marked.ownerId)]);
      if (owner) {
        const to = ruleRecipients(rules.visit.notDone, { ownerUserId: owner.userId, ownerTlUserId: owner.teamLeader?.userId ?? null });
        await this.notifications.notify({ event: "lead.visit_not_done", text: `${owner.name}: ${stageLabel(marked.kind)} ${cairo(marked.at)} مع ${marked.name} اتعلّمت إنها محصلتش`,
          link: `/leads?open=${id}`, to, channels: [...rules.visit.notDone.ch] });
      }
    }
    return this.get(me, id);
  }

  /** The automatic stage move of a Visit / Meeting, recorded like the demo («المرحلة اتنقلت لوحدها لـ …») and audited. */
  private async moveStage(tx: Prisma.TransactionClient, me: CurrentUser, id: string, lead: { stage: string; qualified: boolean }, to: LeadStage | null) {
    if (!to) return;
    await this.repo.setStage(tx, id, toDb(to), isQualifiedAfter(lead.qualified, to));
    await this.repo.addActivity(tx, id, "stage", `المرحلة اتنقلت لوحدها لـ ${stageLabel(to)}`, null);
    await this.audit.record({ module: "leads", entity: "Lead", entityId: id, action: "stage", userId: me.id, before: { stage: lead.stage }, after: { stage: toDb(to) } }, tx);
  }

  /** The picked units as «project · space» (client 10/12). New picks must be open units a salesperson may see; ones already on the visit may stay. */
  private async visitUnitCodes(ids: string[], kept: string[]) {
    const fresh = ids.filter((u) => !kept.includes(u));
    const open = await this.inventory.openForVisit(fresh);
    if (fresh.some((u) => !open.has(u))) throw new BadRequestException("فيه وحدة مش متاحة · اختار من القايمة");
    return this.inventory.labels(ids);
  }

  /** The first line of the Activity, in the demo's words: who entered the lead and where it went. */
  private async createdText(tx: Prisma.TransactionClient, me: CurrentUser, placement: LeadPlacement, assignedToId: string | null) {
    const by = `اتعمل بواسطة ${me.name}`;
    if (placement.kind === "telesales") return `${by} · فضل عند Telesales`;
    if (placement.kind === "own") return `${by} · فضل عنده (هو اللي دخّله)`;
    if (!assignedToId) return by; // nobody covers the area yet: Operations assigns it by hand
    const [salesperson] = await this.repo.employeeNames([assignedToId], tx);
    return `${by} · اتوزع لـ ${salesperson?.name ?? ""}`;
  }
}

const isId = (x: string | null): x is string => !!x;
const NO_VISIT = "الميعاد ده مش موجود";
const stageOf = (db: string) => (STAGE_LABEL.get(db) ?? db) as LeadStage;
const kindOf = (db: string): VisitKind => (db === "meeting" ? "Meeting" : "Visit");
/** A time as the Activity writes it, in Cairo. */
const cairo = (d: Date) => d.toLocaleString("ar-EG-u-nu-latn", { timeZone: "Africa/Cairo", dateStyle: "medium", timeStyle: "short" });
/** Demo: «Visit 5 نوف 11:30 على: U-101، U-102 · دور 4 في مبنى B6». */
// client 14/12: a booked one reads «Showing pending · …» on the lead's Activity until it's marked done or not
const visitText = (v: VisitInput, at: Date, codes: Map<string, string>, pending = false) =>
  `${stageLabel(v.kind)}${pending ? " pending ·" : ""} ${cairo(at)} على: ${v.unitIds.map((u) => codes.get(u)).join("، ") || "—"}${v.extra ? ` · ${v.extra}` : ""}`;

/** An audit entry as one readable line of the Logs tab. */
function auditText(a: { entity: string; action: string; before: unknown; after: unknown }): string {
  const field = (v: unknown, k: string) => (v && typeof v === "object" && k in v ? String((v as Record<string, unknown>)[k]) : "");
  const stage = (v: unknown) => stageLabel(STAGE_LABEL.get(field(v, "stage")) ?? field(v, "stage"));
  switch (`${a.entity}:${a.action}`) {
    case "Lead:delete": return "الليد اتمسح (راح الـ Trash)"; // client 14/12
    case "Lead:restore": return "الليد رجع من الـ Trash";
    case "Lead:create": return "اتعمل الليد";
    case "Lead:update": return "اتعدّلت بيانات الليد";
    case "Lead:archive": return "الليد اتأرشف";
    case "Lead:stage": return `المرحلة اتغيرت من ${stage(a.before)} لـ ${stage(a.after)}`; // words, not an arrow: RTL flips «←» between two English names
    case "Lead:handover": return "اتنقل لحد تاني (الحساب اتوقف)";
    case "Lead:duplicate-decision": return "قرار الأوبريشن في التكرار";
    case "Lead:reassign": return field(a.before, "name") && field(a.before, "name") !== "null" ? `اتسحب يدوي من ${field(a.before, "name")} لـ ${field(a.after, "name")}` : `اتحوّل يدوي لـ ${field(a.after, "name")}`;
    case "LeadActivity:comment": return `كومنت: ${field(a.after, "text")}`;
    case "LeadActivity:tl_comment": return `كومنت للتيم ليدر: ${field(a.after, "text")}`; // Nancy 16/12
    case "LeadCall:call": return "مكالمة اتسجّلت";
    case "LeadVisit:create": return `اتحدد ${stageLabel(field(a.after, "kind"))}`;
    case "LeadVisit:update": return `اتعدّل ميعاد الـ ${stageLabel(field(a.after, "kind"))}`;
    case "LeadVisit:done": return "الميعاد اتعلّم Done";
    case "LeadVisit:not-done": return "الميعاد اتعلّم «معملتهاش»";
    case "LeadUnitStep:list": return "اتبعتله List of options";
    case "LeadUnitStep:shortlist": return "اتحفظ Short list";
    case "LeadDuplicate:create": return "حد دخّل العميل ده تاني · طلب تكرار للأوبريشن";
    default: return `${a.entity} · ${a.action}`;
  }
}
const iso = (d: Date | null) => d?.toISOString() ?? null;

/** M-09: the export's hidden columns, blank (the controller leaves them out too). */
function hiddenExport(r: { company: { name: string } | null; phones: string[]; email: string | null; area: string; type: string; space: number | null; budget: Prisma.Decimal | null; channel: string; channelType: string | null; campaign: { id: string; name: string } | null }, hidden: ReadonlySet<string>) {
  const h = (k: string) => hidden.has(k);
  return {
    company: h("company") ? null : r.company, phones: h("phones") ? [] : r.phones, email: h("email") ? null : r.email, area: h("area") ? "" : r.area, type: h("type") ? "" : r.type,
    space: h("space") ? null : r.space, budget: h("budget") ? null : r.budget, channel: h("channel") ? "" : r.channel, campaign: h("campaign") ? null : r.campaign,
    channelType: h("channelType") ? null : r.channelType,
  };
}

type SlaClock = (r: Pick<LeadRecord, "stage" | "touched" | "ownedByTelesales" | "assignedAt">) => LeadRow["sla"];

function toRow({ assignedToId, budget, kind, company, brokerCompany, ...r }: LeadRecord, names: Map<string, string>, sla: SlaClock): LeadRow {
  return {
    ...r, kind: kind === "BROKER" ? "broker" : "client", budget: budget?.toFixed(2) ?? null, // money on the wire is a decimal string
    budgetUnit: r.budgetUnit === "sqm" ? "sqm" : null, phoneOwner: r.phoneOwner === "broker" || r.phoneOwner === "client" ? r.phoneOwner : null,
    company: company?.name ?? brokerCompany ?? null, // 1.31: under the name in the list; a broker's own (client 17/12)
    stage: STAGE_LABEL.get(r.stage) ?? r.stage, sla: sla(r),
    assignedTo: assignedToId ? { id: assignedToId, name: names.get(assignedToId) ?? "" } : null,
    assignedAt: iso(r.assignedAt), arrivedAt: r.arrivedAt.toISOString(), createdAt: r.createdAt.toISOString(),
  };
}

function toDetail(lead: Omit<LeadDetailRecord, "commentsFrom">, salespeople: Map<string, string>, people: Map<string, string>, sla: SlaClock, inv: ReadonlySet<string> = new Set()): Omit<LeadDetail, "canSeeLogs" | "logCount" | "canWriteTlNote" | "canTransfer"> {
  const { activities, visits, firstActionAt, firstCallAt, email, condition, note, post, channelType, noAnswerCount, rotation, newLeadRequestedAt, newLeadRoutedAt, _count, tlNote, tlNoteAt, tlNoteById, createdById, ...row } = lead;
  const now = Date.now();
  return {
    ...toRow(row, salespeople, sla), email, condition, note, post, channelType, noAnswerCount, rotation, newLeadPending: !!newLeadRequestedAt && !newLeadRoutedAt,
    hasDeal: _count.deals > 0, firstActionAt: iso(firstActionAt),
    createdBy: people.has(createdById) ? { id: createdById, name: people.get(createdById)! } : null, // 14.4 «مين دخّل الليد»
    tlNote: tlNote && tlNoteAt ? { text: tlNote, by: tlNoteById ? people.get(tlNoteById) ?? null : null, at: tlNoteAt.toISOString() } : null, // 1.33
    firstCallAt: iso(firstCallAt), firstCallOnTime: firstCallOnTime(row.arrivedAt, firstCallAt),
    activities: activities.map(({ byUserId, at, ...a }) => ({
      ...a, at: at.toISOString(), by: byUserId ? { id: byUserId, name: people.get(byUserId) ?? "" } : null,
    })),
    visits: visits.map((v): VisitRow => ({
      id: v.id, kind: kindOf(v.kind), at: v.at.toISOString(), extra: v.extra, outcome: v.outcome === "done" || v.outcome === "not_done" ? v.outcome : null,
      due: !v.outcome && v.postponeStatus !== "pending" && v.postponeStatus !== "approved" && v.at.getTime() <= now, units: v.units.map((u) => (inv.has("space") ? { ...u.unit, space: 0 } : u.unit)), // M-09: the inventory's hidden space
      postpone: v.postponeStatus === "pending" || v.postponeStatus === "approved" || v.postponeStatus === "rejected" ? { status: v.postponeStatus, reason: v.postponeReason ?? "", canDecide: false } : null,
    })),
  };
}

/** The answers kept on the lead; anything unreadable counts as unanswered. */
function storedAnswers(v: unknown): RecommendAnswers {
  const parsed = RecommendAnswers.safeParse(v ?? {});
  return parsed.success ? parsed.data : {};
}

/** What the lead says the client wants, for the recommendations (M-03 3.2). */
function needOf(lead: { type: string; space: number | null; condition: string | null; budget: Prisma.Decimal | null; budgetUnit?: string | null; area: string }): ClientNeed {
  // client 17/12: a budget per m² is the total for the space wanted (unknown without a space: no budget filter then)
  const b = lead.budget ? fromDecimal(lead.budget.toFixed(2)) : null;
  const budget = b === null ? null : lead.budgetUnit === "sqm" ? (lead.space ? b * lead.space : null) : b;
  return { type: lead.type, space: lead.space, condition: lead.condition, budget, area: lead.area };
}
