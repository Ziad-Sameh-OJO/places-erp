import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Prisma, PrismaClient } from "@places/db";
import type { HrActionsView, HrSettings, NewOneOnOne, NewPenalty, OneOnOnesView, PenaltiesView, PenaltyView } from "@places/contracts";
import { deductionAmount, fromDecimal, localDate, oneOnOneDue, penaltyCounts, penaltyDaysOk, rulesProblem, toDecimal } from "@places/domain";
import { PRISMA } from "../../core/database/database.module";
import { AuditService } from "../../core/audit/audit.service";
import type { CurrentUser } from "../../core/auth/current-user.decorator";
import { NotificationsService } from "../../core/notifications/notifications.service";
import { HrRepository, RULES_KEY, type Tx } from "./hr.repository";
import { hidePenalty } from "./hr-fields";
import { EmployeeFileService } from "./employee-file.service";

type Run = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
const QUESTIONS = "hr.oneQuestions";
/** The demo's questions until HR sets their own (M-05 3.1: «بتتدخّل مرة واحدة وتظهر في كل 1-to-1»). */
const DEFAULT_QUESTIONS = ["أكتر حاجة بتعطلك في الشغل؟", "محتاج تدريب في إيه؟", "تقييمك لنفسك الشهر ده؟", "إيه اللي محتاج يتغير في الفريق؟"];
const TYPES = "penaltyTypes";
/** HR, 15 Nov: a neutral starter list (as seeded) until HR sets the company's own (the client hasn't sent it). */
const DEFAULT_TYPES = ["تأخير متكرر", "سلوك", "مخالفة نظام الشغل"];
const day = (s: string) => new Date(`${s}T00:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const PEN = { include: { employee: { select: { id: true, name: true, salary: true } } } } as const;

/**
 * M-05 · penalties (7.7) and the 1-to-1 (7.8). A penalty HR writes is approved at once; a Team Leader's proposal for his
 * team waits for HR. Only approved penalties reach the deductions and block «الموظف المثالي». The 1-to-1 is monthly,
 * with HR's questions; «حل الـ HR» has a due date and rings once (worker). Everything audited.
 */
@Injectable()
export class PeopleCareService {
  constructor(@Inject(PRISMA) private readonly db: PrismaClient, private readonly audit: AuditService, private readonly notifications: NotificationsService, private readonly repo: HrRepository, private readonly file: EmployeeFileService) {}

  private scope(me: CurrentUser): Prisma.EmployeeWhereInput {
    switch (me.grants.scope) {
      case "all": return {};
      case "dept": return me.department ? { department: me.department } : { userId: me.id };
      case "team": return { id: { in: me.teamIds } };
      case "own": return { userId: me.id };
    }
  }
  private isHr = (me: CurrentUser) => me.grants.scope === "all" && me.grants.can("hr", "edit");

  private async names(ids: string[]) {
    return new Map((await this.db.employee.findMany({ where: { userId: { in: ids } }, select: { userId: true, name: true } })).map((e) => [e.userId, e.name]));
  }

  async penalties(me: CurrentUser, month = localDate(new Date()).slice(0, 7)): Promise<PenaltiesView> {
    const end = iso(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)));
    const items = await this.between(me, `${month}-01`, end);
    const ok = items.filter((i) => penaltyCounts(i.status));
    return { month, items, totals: { approved: ok.length, pending: items.filter((i) => i.status === "pending").length, deductions: toDecimal(ok.reduce((s, i) => s + fromDecimal(i.deductionAmount), 0)) } };
  }

  /**
   * The penalties of the Cairo days from–to (both included) in my scope, newest first. `notRejected`: the owners'
   * dashboard «الجزاءات» (client 2/12) lists what was given, pending HR's approval or approved (penaltyBlocksIdeal).
   */
  async between(me: CurrentUser, from: string, to: string, notRejected = false): Promise<PenaltyView[]> {
    const rows = await this.db.penalty.findMany({
      where: { day: { gte: day(from), lte: day(to) }, employee: this.scope(me), ...(notRejected ? { status: { not: "rejected" } } : {}) }, ...PEN, orderBy: [{ day: "desc" }, { createdAt: "desc" }],
    });
    const by = await this.names(rows.map((r) => r.byUserId)), hidden = me.fields.hidden("hr");
    return rows.map((r): PenaltyView => ({
      id: r.id, employeeId: r.employeeId, name: r.employee.name, day: iso(r.day), type: r.type, text: r.text, deductionDays: Number(r.deductionDays),
      deductionAmount: toDecimal(deductionAmount(fromDecimal(r.employee.salary.toFixed(2)), Number(r.deductionDays))), status: r.status as PenaltyView["status"], by: by.get(r.byUserId) ?? "",
      canDecide: r.status === "pending" && this.isHr(me),
    })).map((x) => hidePenalty(x, hidden)); // M-09: a hidden amount (and so the total) never leaves the API
  }

  async addPenalty(me: CurrentUser, p: NewPenalty, run: Run) {
    if (!penaltyDaysOk(p.deductionDays)) throw new BadRequestException("الخصم ربع يوم أو نص أو أيام لحد 3");
    if (p.day > localDate(new Date())) throw new BadRequestException("مينفعش يوم بعد النهارده");
    const hr = this.isHr(me);
    if (!(await this.penaltyTypes()).includes(p.type)) throw new BadRequestException("نوع الجزاء مش في القايمة");
    const saved = await run(async (tx) => {
      const e = await tx.employee.findFirst({ where: { AND: [{ id: p.employeeId }, this.scope(me)] }, select: { id: true, name: true, userId: true } });
      if (!e) throw new NotFoundException("الموظف مش موجود");
      if (e.userId === me.id) throw new ForbiddenException("مينفعش تسجّل جزاء على نفسك");
      const r = await tx.penalty.create({ data: { employeeId: e.id, day: day(p.day), type: p.type, text: p.text, deductionDays: p.deductionDays, byUserId: me.id, status: hr ? "approved" : "pending", ...(hr ? { approvedById: me.id, decidedAt: new Date() } : {}) } });
      await this.audit.record({ module: "hr", entity: "Penalty", entityId: r.id, action: "create", userId: me.id, after: { employee: e.name, day: p.day, type: p.type, text: p.text, deductionDays: p.deductionDays, status: r.status } }, tx);
      return { r, e };
    });
    if (!hr) await this.notifications.notify({ event: "hr.penalty", link: "/hr", text: `جزاء مقترح على ${saved.e.name}: ${p.text} · مستني موافقتك` });
    return { id: saved.r.id, status: saved.r.status };
  }

  async decidePenalty(me: CurrentUser, id: string, approve: boolean, run: Run) {
    if (!this.isHr(me)) throw new ForbiddenException("الموافقة على الجزاءات للـ HR");
    return run(async (tx) => {
      const r = await tx.penalty.findUnique({ where: { id } });
      if (!r) throw new NotFoundException("الجزاء مش موجود");
      if (r.status !== "pending") throw new BadRequestException("الجزاء ده اتقرر قبل كده");
      const status = approve ? "approved" : "rejected";
      // only from «pending»: an approve and a reject at the same moment can't both land
      const n = await tx.penalty.updateMany({ where: { id, status: "pending" }, data: { status, approvedById: me.id, decidedAt: new Date() } });
      if (!n.count) throw new BadRequestException("الجزاء ده اتقرر قبل كده");
      await this.audit.record({ module: "hr", entity: "Penalty", entityId: id, action: approve ? "approve" : "reject", userId: me.id, before: { status: r.status }, after: { status } }, tx);
      return { id, status };
    });
  }

  async removePenalty(me: CurrentUser, id: string, run: Run) {
    if (!this.isHr(me)) throw new ForbiddenException("مسح الجزاءات للـ HR");
    return run(async (tx) => {
      const r = await tx.penalty.findUnique({ where: { id } });
      if (!r) throw new NotFoundException("الجزاء مش موجود");
      await tx.penalty.delete({ where: { id } });
      await this.audit.record({ module: "hr", entity: "Penalty", entityId: id, action: "delete", userId: me.id, before: { day: iso(r.day), text: r.text, deductionDays: Number(r.deductionDays), status: r.status } }, tx);
      return { id };
    });
  }

  /* ---- HR, 15 Nov · «شرايح وأنواع الخصم»: the company's deduction rules and the penalty types ---- */
  async penaltyTypes(): Promise<string[]> {
    return ((await this.db.setting.findUnique({ where: { key: TYPES } }))?.value as string[] | null) ?? DEFAULT_TYPES;
  }

  async settings(): Promise<HrSettings> {
    const [rules, penaltyTypes] = await Promise.all([this.repo.deductionRules(), this.penaltyTypes()]);
    return { rules, penaltyTypes };
  }

  /** HR only (hr: edit, scope all). Penalties already recorded keep the type they were given, even one renamed or removed. */
  async saveSettings(me: CurrentUser, s: HrSettings, run: Run): Promise<HrSettings> {
    if (!this.isHr(me)) throw new ForbiddenException("شرايح الخصم للـ HR");
    const bad = rulesProblem(s.rules);
    if (bad) throw new BadRequestException(bad);
    if (new Set(s.penaltyTypes).size !== s.penaltyTypes.length) throw new BadRequestException("نوع الجزاء متكرر");
    return run(async (tx) => {
      const before = await this.settings();
      await tx.setting.upsert({ where: { key: RULES_KEY }, create: { key: RULES_KEY, value: s.rules }, update: { value: s.rules } });
      await tx.setting.upsert({ where: { key: TYPES }, create: { key: TYPES, value: s.penaltyTypes }, update: { value: s.penaltyTypes } });
      await this.audit.record({ module: "hr", entity: "Setting", entityId: RULES_KEY, action: "update", userId: me.id, before: { ...before }, after: { ...s } }, tx);
      return s;
    });
  }

  /* ---- 7.8 · the 1-to-1 ---- */
  async questions(): Promise<string[]> {
    const s = await this.db.setting.findUnique({ where: { key: QUESTIONS } });
    return (s?.value as string[] | null) ?? DEFAULT_QUESTIONS;
  }

  async setQuestions(me: CurrentUser, questions: string[], run: Run) {
    if (!this.isHr(me)) throw new ForbiddenException("أسئلة الـ 1-to-1 بيحددها الـ HR"); // company-wide, like the deduction rules
    return run(async (tx) => {
      const before = await this.questions();
      await tx.setting.upsert({ where: { key: QUESTIONS }, create: { key: QUESTIONS, value: questions }, update: { value: questions } });
      await this.audit.record({ module: "hr", entity: "Setting", entityId: QUESTIONS, action: "update", userId: me.id, before: { questions: before }, after: { questions } }, tx);
      return { questions };
    });
  }

  /**
   * M-05 4.1: the 1-to-1 notes are about the person, never for them — a Team Leader's scope (his team) includes his own
   * file, so his own sessions (and HR's action on him) are taken out here.
   */
  private notMine = (me: CurrentUser): Prisma.EmployeeWhereInput => ({ NOT: { userId: me.id } });

  async oneOnOnes(me: CurrentUser, employeeId: string): Promise<OneOnOnesView> {
    const e = await this.db.employee.findFirst({ where: { AND: [{ id: employeeId }, this.scope(me), this.notMine(me)] }, select: { id: true } });
    if (!e) throw new NotFoundException("الموظف مش موجود");
    const [rows, questions] = await Promise.all([this.db.oneOnOne.findMany({ where: { employeeId }, orderBy: { heldOn: "desc" } }), this.questions()]);
    const by = await this.names(rows.map((r) => r.byUserId ?? ""));
    return {
      questions, due: oneOnOneDue(rows[0] ? iso(rows[0].heldOn) : null, localDate(new Date())) === "due",
      items: rows.map((r) => ({ id: r.id, heldOn: iso(r.heldOn), answers: r.answers as Record<string, string>, hrAction: r.hrAction, hrActionDue: r.hrActionDue ? iso(r.hrActionDue) : null, hrActionDone: r.hrActionDone, by: by.get(r.byUserId ?? "") ?? "" })),
    };
  }

  async addOneOnOne(me: CurrentUser, employeeId: string, o: NewOneOnOne, run: Run) {
    if (o.hrAction && !o.hrActionDue) throw new BadRequestException("«حل الـ HR» لازم يتحدد له ميعاد");
    if (o.heldOn > localDate(new Date())) throw new BadRequestException("مينفعش يوم بعد النهارده");
    const saved = await run(async (tx) => {
      // 13.3: only someone in the caller's scope, as oneOnOnes() reads (an hr: edit override on a TL stays on his team)
      const e = await tx.employee.findFirst({ where: { AND: [{ id: employeeId }, this.scope(me), this.notMine(me)] }, select: { id: true, name: true } });
      if (!e) throw new NotFoundException("الموظف مش موجود");
      const r = await tx.oneOnOne.create({ data: { employeeId, heldOn: day(o.heldOn), answers: o.answers, hrAction: o.hrAction || null, hrActionDue: o.hrActionDue ? day(o.hrActionDue) : null, byUserId: me.id } });
      await this.audit.record({ module: "hr", entity: "OneOnOne", entityId: r.id, action: "create", userId: me.id, after: { employee: e.name, heldOn: o.heldOn, hrAction: o.hrAction ?? null, hrActionDue: o.hrActionDue ?? null } }, tx);
      return { id: r.id };
    });
    await this.file.oneOnOneSheet(me, saved.id); // its PDF sheet in the employee file (HR, 15 Nov)
    return saved;
  }

  async actionDone(me: CurrentUser, id: string, run: Run) {
    return run(async (tx) => {
      const r = await tx.oneOnOne.findFirst({ where: { id, employee: { AND: [this.scope(me), this.notMine(me)] } } });
      if (!r || !r.hrAction) throw new NotFoundException("مفيش حل HR في الجلسة دي");
      await tx.oneOnOne.update({ where: { id }, data: { hrActionDone: true } });
      await this.audit.record({ module: "hr", entity: "OneOnOne", entityId: id, action: "action-done", userId: me.id, after: { hrAction: r.hrAction } }, tx);
      return { id };
    });
  }

  /** Open «حل الـ HR» items, the late ones first. 13.3: in the caller's scope, as oneOnOnes() (a TL with hr: edit sees his team's only). */
  async actions(me: CurrentUser): Promise<HrActionsView> {
    const today = localDate(new Date());
    const rows = await this.db.oneOnOne.findMany({ where: { hrAction: { not: null }, hrActionDone: false, employee: { AND: [this.scope(me), this.notMine(me)] } }, include: { employee: { select: { id: true, name: true } } }, orderBy: { hrActionDue: "asc" } });
    return { items: rows.map((r) => ({ id: r.id, employeeId: r.employeeId, name: r.employee.name, action: r.hrAction!, due: r.hrActionDue ? iso(r.hrActionDue) : today, late: !!r.hrActionDue && iso(r.hrActionDue) < today })) };
  }
}
