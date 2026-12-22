import { BadRequestException, ConflictException, Inject, Injectable } from "@nestjs/common";
import type { PrismaClient } from "@places/db";
import { LIST_DEFAULTS, type PayrollAdjust, type PayrollRunInput, type PayrollView } from "@places/contracts";
import {
  ADMIN_SALARIES, ADVANCES_PARENT, INSURANCE_DUE, SALES_SALARIES, VOUCHER_LABEL, asListValues, formatEGP, sheetDeduction, totalsByMethod, fromDecimal, localDate, monthLabel, paidSplit, payRow, payrollDueDate, payrollMonth, payrollLines, salaryLine, toDecimal,
  type PayrollField, type Piasters,
} from "@places/domain";
import { PRISMA } from "../../core/database/database.module";
import { AuditService } from "../../core/audit/audit.service";
import type { CurrentUser } from "../../core/auth/current-user.decorator";
import { NotificationsService } from "../../core/notifications/notifications.service";
import { LedgerService } from "./ledger.service";
import { AttendanceService } from "../hr/attendance.service";
import { InsuranceService } from "../hr/insurance.service";
import type { Tx } from "./ledger.repository";

type Run = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
const dec = (v: { toFixed(n: number): string } | null | undefined): Piasters => (v ? fromDecimal(v.toFixed(2)) : 0);
const PAY_DAY = "finance.payDay";
const CASH_KINDS = new Set(["treasury", "bank", "wallet"]);

/**
 * M-07 · «المرتبات» (9.14, with 9.3's monthly advance deduction): everyone at once, as one voucher «صرف مرتبات» with
 * one entry (5202 / 5301 → each person's 131xx + the safe / bank). Once a month; every employee hears their net.
 * Attendance + penalty deductions join once HR approves the month (7.9); until then they are 0.
 */
@Injectable()
export class PayrollService {
  constructor(
    @Inject(PRISMA) private readonly db: PrismaClient,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly attendance: AttendanceService,
    private readonly insurance: InsuranceService,
  ) {}

  private async payDay(tx: Tx | PrismaClient = this.db) {
    const s = await tx.setting.findUnique({ where: { key: PAY_DAY } });
    return typeof s?.value === "number" ? s.value : 1;
  }

  /**
   * Each person's row this month: salary, HR's approved deductions in their columns (0 until HR approves), insurance,
   * the advance deduction chosen, net — with the accountant's edits (client 2/12) over HR's figures.
   */
  private async rows(month: string, tx: Tx | PrismaClient = this.db) {
    const [people, holders, plans, approved, adjustments] = await Promise.all([
      tx.employee.findMany({ where: { user: { status: "ACTIVE" }, salary: { gt: 0 } }, select: { userId: true, name: true, salary: true, payMethod: true, user: { select: { roles: { select: { role: { select: { key: true } } } } } } }, orderBy: { name: "asc" } }),
      tx.account.findMany({ where: { parent: { code: ADVANCES_PARENT }, holderId: { not: null }, archivedAt: null }, select: { id: true, holderId: true } }),
      tx.advanceDeduction.findMany({ where: { month: { lte: month } }, orderBy: { month: "desc" } }),
      this.attendance.approvedDeductions(month, tx),
      tx.payrollAdjustment.findMany({ where: { month } }),
    ]);
    const insured = await this.insurance.monthly(month, tx);
    const sums = holders.length ? await tx.journalLine.groupBy({ by: ["accountId"], where: { accountId: { in: holders.map((h) => h.id) } }, _sum: { debit: true, credit: true } }) : [];
    return people.map((p) => {
      const acc = holders.find((h) => h.holderId === p.userId), s = acc ? sums.find((x) => x.accountId === acc.id) : undefined;
      const left = s ? dec(s._sum.debit) - dec(s._sum.credit) : 0;
      // this month's choice, or the latest one before it («الشهر الجاي بيبدأ بنفس الاختيار»)
      const plan = plans.find((x) => x.userId === p.userId);
      const hr = approved?.get(p.userId);
      const base: Record<PayrollField, Piasters | null> = { deductions: hr?.deductions ?? 0, late: hr ? hr.late : 0, kpi: hr?.kpi ?? 0, insurance: insured.get(p.userId) ?? 0, manual: 0 };
      const edits = adjustments.filter((a) => a.userId === p.userId);
      const v = { ...base };
      for (const a of edits) v[a.field as PayrollField] = dec(a.value);
      const parts = { deductions: v.deductions ?? 0, late: v.late ?? 0, kpi: v.kpi ?? 0, manual: v.manual ?? 0 };
      const r = payRow({ salary: dec(p.salary), attendance: sheetDeduction(parts), advanceLeft: Math.max(0, left), advancePlan: plan ? dec(plan.amount) : null, insurance: v.insurance ?? 0 });
      return { userId: p.userId, name: p.name, line: salaryLine(p.user.roles.map((x) => x.role.key)), advanceLeft: Math.max(0, left), advanceAccountId: acc?.id ?? null, payMethod: p.payMethod,
        ...parts, late: v.late, edits, ...r };
    });
  }

  /**
   * #690 · a paid month shows what was paid, from the run's own lines: a raise, someone leaving or the advance paid off
   * afterwards must not change it. Only «عليه سلفة» (it opens the account's ledger) stays today's.
   */
  private async paidRows(runId: string, month: string): Promise<Awaited<ReturnType<PayrollService["rows"]>>> {
    const [lines, live, adjustments] = await Promise.all([
      this.db.payrollLine.findMany({ where: { runId }, orderBy: { name: "asc" } }), this.rows(month), this.db.payrollAdjustment.findMany({ where: { month } }),
    ]);
    return lines.map((l) => {
      const now = live.find((r) => r.userId === l.userId), attendance = dec(l.attendance);
      const kept = l.deductions ? { deductions: dec(l.deductions), late: l.late ? dec(l.late) : null, kpi: dec(l.kpi), manual: dec(l.manual) } : null;
      return { userId: l.userId, name: l.name, line: l.line === "sales" ? "sales" as const : "admin" as const, advanceLeft: now?.advanceLeft ?? 0, advanceAccountId: now?.advanceAccountId ?? null,
        payMethod: kept ? l.payMethod : now?.payMethod ?? null, ...paidSplit(attendance, kept, now ?? null), edits: adjustments.filter((a) => a.userId === l.userId),
        salary: dec(l.salary), attendance, insurance: dec(l.insurance), advance: dec(l.advance), net: dec(l.net) };
    });
  }

  async view(): Promise<PayrollView> {
    const today = localDate(new Date()), month = payrollMonth(today);
    const [day, run, approved] = await Promise.all([this.payDay(), this.db.payrollRun.findUnique({ where: { month } }), this.attendance.approvedDeductions(month)]);
    const rows = run ? await this.paidRows(run.id, month) : await this.rows(month);
    const move = run ? await this.db.treasuryMove.findUnique({ where: { id: run.moveId }, select: { id: true, no: true, from: { select: { name: true } } } }) : null;
    const t = (k: "salary" | "attendance" | "deductions" | "kpi" | "manual" | "insurance" | "advance" | "net") => toDecimal(rows.reduce((s, r) => s + r[k], 0));
    const [methods, editors] = await Promise.all([
      this.db.setting.findUnique({ where: { key: "payMethods" } }),
      this.db.employee.findMany({ where: { userId: { in: [...new Set(rows.flatMap((r) => r.edits.map((e) => e.byId)))] } }, select: { userId: true, name: true } }),
    ]);
    const order = methods ? asListValues(methods.value).map((i) => i.value) : LIST_DEFAULTS.payMethods;
    const edits = (r: (typeof rows)[number]) => Object.fromEntries(r.edits.map((e) => [e.field, { original: e.original.toFixed(2), by: editors.find((x) => x.userId === e.byId)?.name ?? "", at: e.at.toISOString(), reason: e.reason }]));
    return {
      month, label: monthLabel(month), payDay: day, deductionsApproved: !!approved, due: !run && today >= payrollDueDate(month, day),
      run: run && move ? { id: run.id, at: run.at.toISOString(), net: toDecimal(dec(run.net)), gross: toDecimal(dec(run.gross)), from: move.from?.name ?? "", move: { id: move.id, no: `MV-${move.no}` } } : null,
      rows: rows.map((r) => ({ userId: r.userId, name: r.name, line: r.line, salary: toDecimal(r.salary), attendance: toDecimal(r.attendance),
        deductions: toDecimal(r.deductions), late: r.late === null ? null : toDecimal(r.late), kpi: toDecimal(r.kpi), manual: toDecimal(r.manual),
        advanceLeft: toDecimal(r.advanceLeft), advance: toDecimal(r.advance), insurance: toDecimal(r.insurance), net: toDecimal(r.net), advanceAccountId: r.advanceAccountId, payMethod: r.payMethod, edits: edits(r) })),
      totals: { salary: t("salary"), attendance: t("attendance"), deductions: t("deductions"), late: toDecimal(rows.reduce((s, r) => s + (r.late ?? 0), 0)), kpi: t("kpi"), manual: t("manual"),
        insurance: t("insurance"), advance: t("advance"), net: t("net"), people: rows.length },
      byMethod: totalsByMethod(rows, order).map((m) => ({ method: m.method, net: toDecimal(m.net) })),
    };
  }

  async setPayDay(me: CurrentUser, day: number, run: Run) {
    return run(async (tx) => {
      const before = await this.payDay(tx);
      await tx.setting.upsert({ where: { key: PAY_DAY }, create: { key: PAY_DAY, value: day }, update: { value: day } });
      await this.audit.record({ module: "finance", entity: "Setting", entityId: PAY_DAY, action: "update", userId: me.id, before: { day: before }, after: { day } }, tx);
      return { day };
    });
  }

  /** «يتخصم كام الشهر ده» (9.3): not more than what's left on the advance. */
  async planAdvance(me: CurrentUser, userId: string, amount: string, run: Run) {
    return run(async (tx) => {
      const month = payrollMonth(localDate(new Date()));
      await this.ledger.lock(`payroll:${month}`, tx); // not while the month is being paid
      if (await tx.payrollRun.findUnique({ where: { month } })) throw new BadRequestException("مرتبات الشهر ده اتصرفت قبل كده");
      const row = (await this.rows(month, tx)).find((r) => r.userId === userId);
      if (!row) throw new BadRequestException("الموظف ده مالوش مرتب");
      const v = fromDecimal(amount);
      if (v < 0) throw new BadRequestException("المبلغ مايبقاش بالسالب");
      if (v > row.advanceLeft) throw new BadRequestException(`عليه ${formatEGP(row.advanceLeft)} بس`);
      const before = await tx.advanceDeduction.findUnique({ where: { userId_month: { userId, month } } });
      await tx.advanceDeduction.upsert({ where: { userId_month: { userId, month } }, create: { userId, month, amount, byId: me.id }, update: { amount, byId: me.id } });
      await this.audit.record({ module: "finance", entity: "AdvanceDeduction", entityId: `${userId}:${month}`, action: before ? "update" : "create", userId: me.id,
        before: before ? { amount: before.amount.toFixed(2) } : null, after: { amount: toDecimal(v), month } }, tx);
      return { userId, month, amount: toDecimal(v) };
    });
  }

  /**
   * Client 2/12 (Ahmed Ashraf): the accountant edits a figure of HR's approved sheet before paying, with a reason; kept
   * apart from HR's snapshot (PayrollAdjustment, the first original kept), the net recomputed from it. Back to the
   * original = the edit is dropped. Locked once the month is paid (409).
   */
  async adjust(me: CurrentUser, userId: string, field: PayrollField, input: PayrollAdjust, run: Run) {
    return run(async (tx) => {
      const month = payrollMonth(localDate(new Date()));
      await this.ledger.lock(`payroll:${month}`, tx); // not while the month is being paid
      if (await tx.payrollRun.findUnique({ where: { month } })) throw new ConflictException("مرتبات الشهر ده اتصرفت · مفيش تعديل");
      if (!(await tx.deductionApproval.findUnique({ where: { month }, select: { id: true } }))) throw new BadRequestException(`الـ HR لسه ماعتمدش خصومات شهر ${monthLabel(month)}`);
      const row = (await this.rows(month, tx)).find((r) => r.userId === userId);
      if (!row) throw new BadRequestException("الموظف ده مالوش مرتب");
      const v = fromDecimal(input.value);
      // the KPI can be a deduction (−) and «تعديل يدوي» either way; the rest are amounts taken off
      if (v < 0 && field !== "kpi" && field !== "manual") throw new BadRequestException("المبلغ مايبقاش بالسالب");
      const key = { userId_month_field: { userId, month, field } };
      const had = await tx.payrollAdjustment.findUnique({ where: key });
      const current = row[field] ?? 0, original = had ? dec(had.original) : current;
      if (v === original) { if (had) await tx.payrollAdjustment.delete({ where: key }); }
      else await tx.payrollAdjustment.upsert({ where: key, create: { userId, month, field, original: toDecimal(original), value: toDecimal(v), reason: input.reason, byId: me.id },
        update: { value: toDecimal(v), reason: input.reason, byId: me.id, at: new Date() } });
      await this.audit.record({ module: "finance", entity: "PayrollAdjustment", entityId: `${userId}:${month}:${field}`, action: had ? "update" : "create", userId: me.id,
        before: { [field]: toDecimal(current) }, after: { [field]: toDecimal(v), original: toDecimal(original), reason: input.reason, month } }, tx);
      return { userId, month, field, value: toDecimal(v), original: toDecimal(original) };
    });
  }

  /** «اصرف المرتبات كلها»: one voucher, one entry; refused twice in a month or above the safe's balance. */
  async run(me: CurrentUser, input: PayrollRunInput, run: Run) {
    // review Q2: the month this run pays (the previous one up to the 15th), and only with HR's approved deductions
    const today = localDate(new Date()), month = payrollMonth(today), date = input.date ?? today;
    const result = await run(async (tx) => {
      await this.ledger.lock(`payroll:${month}`, tx); // two «اصرف المرتبات» at once: the second waits, then is refused here
      if (await tx.payrollRun.findUnique({ where: { month } })) throw new BadRequestException("مرتبات الشهر ده اتصرفت قبل كده");
      if (!(await tx.deductionApproval.findUnique({ where: { month }, select: { id: true } }))) throw new BadRequestException(`الـ HR لسه ماعتمدش خصومات شهر ${monthLabel(month)}`);
      const rows = await this.rows(month, tx);
      if (!rows.length) throw new BadRequestException("مفيش مرتبات متسجلة · الـ HR بتدخّلها من فايل الموظف");
      await this.ledger.lockBalances([input.fromId], tx); // a voucher from the same safe at the same moment can't overdraw it
      const { accounts, balance } = await this.ledger.balances(tx);
      const from = accounts.find((a) => a.id === input.fromId);
      if (!from || !from.kind || !CASH_KINDS.has(from.kind)) throw new BadRequestException("اختار الخزنة أو البنك");
      const net = rows.reduce((s, r) => s + r.net, 0), gross = rows.reduce((s, r) => s + r.salary, 0);
      if ((balance.get(from.id) ?? 0) < net) throw new BadRequestException(`الرصيد في ${from.name} (${formatEGP(balance.get(from.id) ?? 0)}) مش كفاية`);
      const code = (c: string) => accounts.find((a) => a.code === c)?.id;
      const admin = code(ADMIN_SALARIES), sales = code(SALES_SALARIES);
      if (!admin || !sales) throw new BadRequestException("حسابات المرتبات (5202 / 5301) مش موجودة في الشجرة");
      const insurance = code(INSURANCE_DUE);
      if (!insurance && rows.some((r) => r.insurance)) throw new BadRequestException("حساب التأمينات المستحقة (21105) مش موجود في الشجرة");
      const lines = payrollLines(rows.map((r) => ({ ...r, ...(r.advanceAccountId ? { advanceAccount: r.advanceAccountId } : {}) })), { admin, sales, from: from.id, ...(insurance ? { insurance } : {}) });
      const label = monthLabel(month);
      const entry = await this.ledger.post(me, { date, nature: VOUCHER_LABEL.payroll, source: "voucher", memo: `مرتبات ${label} · ${rows.length} موظف`, lines }, tx);
      const move = await tx.treasuryMove.create({ data: { kind: "payroll", date: new Date(`${date}T00:00:00Z`), fromId: from.id, amount: toDecimal(net), party: `${rows.length} موظف`, memo: `مرتبات ${label} · ${rows.length} موظف`, entryId: entry.id, createdById: me.id } });
      await this.ledger.linkEntry(entry.id, move.id, tx);
      const payroll = await tx.payrollRun.create({ data: { month, moveId: move.id, fromId: from.id, gross: toDecimal(gross), net: toDecimal(net), createdById: me.id,
        lines: { create: rows.map((r) => ({ userId: r.userId, name: r.name, line: r.line, salary: toDecimal(r.salary), attendance: toDecimal(r.attendance), advance: toDecimal(r.advance), insurance: toDecimal(r.insurance), net: toDecimal(r.net),
          deductions: toDecimal(r.deductions), late: r.late === null ? null : toDecimal(r.late), kpi: toDecimal(r.kpi), manual: toDecimal(r.manual), payMethod: r.payMethod })) } } });
      // this month's deductions stay recorded as the plan that was applied
      for (const r of rows.filter((x) => x.advance)) await tx.advanceDeduction.upsert({ where: { userId_month: { userId: r.userId, month } }, create: { userId: r.userId, month, amount: toDecimal(r.advance), byId: me.id }, update: { amount: toDecimal(r.advance) } });
      await this.audit.record({ module: "finance", entity: "PayrollRun", entityId: payroll.id, action: "create", userId: me.id, after: { month, from: from.code, gross: toDecimal(gross), net: toDecimal(net), people: rows.length, move: `MV-${move.no}`, entry: entry.no } }, tx);
      return { id: payroll.id, month, move: { id: move.id, no: `MV-${move.no}` }, entry, rows, label };
    });
    // every employee hears their net and what's left on their advance
    for (const r of result.rows) {
      const left = r.advanceLeft - r.advance;
      await this.notifications.notify({ event: "finance.payslip", userIds: [r.userId], link: "/profile",
        text: `اتصرف مرتب ${result.label}: ${formatEGP(r.net)}${r.advance ? ` (اتخصم ${formatEGP(r.advance)} سلفة · باقي عليك ${formatEGP(left)})` : ""}` });
    }
    return { id: result.id, month: result.month, move: result.move, entry: result.entry };
  }
}
