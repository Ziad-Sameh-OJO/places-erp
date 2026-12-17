import { Body, Controller, Delete, Get, Inject, Param, Patch, Post, Put, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import { z } from "zod";
import { sendXlsx } from "../../core/http/excel";
import { BillsService } from "./bills.service";
import { PayrollService } from "./payroll.service";
import type { PrismaClient } from "@places/db";
import type { PayrollField } from "@places/domain";
import { AdvancePlan, OpsBonusQuery, RewardsQuery, BudgetPatch, type BudgetRow, ClosePeriod, CloseYear, IncomeQuery, NewUsdMove, LedgerQuery, ExpenseStatementQuery, PayDay, periodOf, PayrollAdjust, PayrollFieldParam, PayrollRunInput, JournalFilters, ManualEntry, NewBill, NewBudgetLine, SkipBill, MoveFilters, NewAccount, NewMove, OpeningBalances, ReviewEntry } from "@places/contracts";
import { PRISMA } from "../../core/database/database.module";
import { DocumentsService, sendPdf } from "../../core/documents/documents.service";
import { ZodPipe } from "../../core/http/zod.pipe";
import { Part, Requires } from "../../core/authz/requires.decorator";
import { partClosed } from "../../core/authz/parts";
import { Me, type CurrentUser } from "../../core/auth/current-user.decorator";
import { LedgerService } from "./ledger.service";
import { VouchersService } from "./vouchers.service";
import type { Tx } from "./ledger.repository";
import { blankHidden, keepFixedEntry, notYours } from "./hidden-fields";

const AMOUNT = "المبلغ";
/** M-09: what the person may not see / change in the accounts. */
const hidden = (me: CurrentUser) => me.fields.hidden("finance");
const fixed = (me: CurrentUser) => me.fields.fixed("finance");
const show = <T>(me: CurrentUser, v: T): T => blankHidden(v, hidden(me));

/**
 * HTTP only: validate input, check the permission, call the service. M-07 · the chart (9.1), the journal (9.5), vouchers (9.2 · 9.3 · 9.11) and the budget.
 * Client 16/12 (Nancy): each tab and button of «المالية» can be closed on its own (`@Part`). Reads that other screens share
 * stay on the module's grant alone: the chart, a ledger, the cash, the accrued, the periods, the income statement, the
 * bills, the budget and the payroll also feed the finance Dashboard on /dashboard, the home page's «مستنيك النهارده»,
 * the tab badges and every voucher.
 */
@Controller("finance")
export class FinanceController {
  constructor(private readonly ledger: LedgerService, private readonly vouchers: VouchersService, private readonly bills: BillsService, private readonly payroll: PayrollService, private readonly docs: DocumentsService, @Inject(PRISMA) private readonly db: PrismaClient) {}

  private readonly run = <T>(fn: (tx: Tx) => Promise<T>) => this.db.$transaction(fn);

  @Get("accounts")
  @Requires("finance", "view")
  async chart(@Me() me: CurrentUser) {
    return show(me, await this.ledger.chart());
  }

  @Get("accounts/:id/ledger")
  @Requires("finance", "view")
  async accountLedger(@Me() me: CurrentUser, @Param("id") id: string, @Query(new ZodPipe(LedgerQuery)) range: LedgerQuery) {
    return show(me, await this.ledger.ledger(id, range));
  }

  /** Client 17/12: «كشف مصروف» on the Cost Center tab — an expense, a period, the person who spent it. */
  @Get("cost-center/expenses")
  @Requires("finance", "view")
  @Part("finance", "tabCostCenter")
  async expenses(@Me() me: CurrentUser, @Query(new ZodPipe(ExpenseStatementQuery)) q: ExpenseStatementQuery) {
    return show(me, await this.ledger.expenses(q));
  }

  @Post("accounts")
  @Requires("finance", "create")
  @Part("finance", "btnAccounts")
  addAccount(@Me() me: CurrentUser, @Body(new ZodPipe(NewAccount)) body: NewAccount) {
    // a read-only «المبلغ»: the account opens without an opening balance
    const { opening, ...rest } = body;
    return this.ledger.addAccount(me, fixed(me).has("amount") || !opening ? rest : { ...rest, opening }, this.run);
  }

  /** Removing a new, unused account: the accountant's "edit" (his role has no delete — M-09 matrix). */
  @Delete("accounts/:id")
  @Requires("finance", "edit")
  removeAccount(@Me() me: CurrentUser, @Param("id") id: string) {
    // «إضافة ومسح الحسابات» rides on «create» while this rides on «edit»: refuse it only when a rule closed that part for
    // someone who has «create», so a role with «edit» alone keeps what it has today (client 16/12)
    if (me.grants.can("finance", "create") && !me.parts.open("finance", "btnAccounts")) throw partClosed();
    return this.ledger.removeAccount(me, id, this.run);
  }

  @Get("journal")
  @Requires("finance", "view")
  @Part("finance", "tabJournal")
  async journal(@Me() me: CurrentUser, @Query(new ZodPipe(JournalFilters)) f: JournalFilters) {
    // searching a hidden «البيان» would tell what it says
    const { q, ...rest } = f;
    return show(me, await this.ledger.journal(hidden(me).has("memo") || !q ? rest : { ...rest, q }));
  }

  @Get("journal/:id")
  @Requires("finance", "view")
  async entry(@Me() me: CurrentUser, @Param("id") id: string) {
    return show(me, await this.ledger.entry(id));
  }

  @Post("opening")
  @Requires("finance", "create")
  @Part("finance", "btnMoves")
  opening(@Me() me: CurrentUser, @Body(new ZodPipe(OpeningBalances)) body: OpeningBalances) {
    if (fixed(me).has("amount")) throw notYours(AMOUNT);
    return this.ledger.opening(me, body, this.run);
  }

  @Get("cash")
  @Requires("finance", "view")
  async cash(@Me() me: CurrentUser) {
    return show(me, await this.vouchers.cash());
  }

  /** client 14/12 (Ahmed Ashraf): every reward of a year, by employee and kind («صرف مكافأة» + the KPI reward with the salary). */
  @Get("rewards")
  @Requires("finance", "view")
  @Part("finance", "tabPayroll")
  rewards(@Query(new ZodPipe(RewardsQuery)) q: RewardsQuery) {
    return this.vouchers.rewards(q);
  }

  /** client 14/12: the operations' fixed bonus due for a quarter, paid and left. */
  @Get("ops-bonus")
  @Requires("finance", "view")
  @Part("finance", "tabPayroll")
  opsBonus(@Query(new ZodPipe(OpsBonusQuery)) q: OpsBonusQuery) {
    return this.vouchers.opsBonus(q);
  }

  @Get("accrued")
  @Requires("finance", "view")
  async accrued(@Me() me: CurrentUser) {
    return show(me, await this.ledger.accrued());
  }

  @Get("moves")
  @Requires("finance", "view")
  @Part("finance", "tabCash")
  async moves(@Me() me: CurrentUser, @Query(new ZodPipe(MoveFilters)) f: MoveFilters) {
    return show(me, await this.vouchers.list(f));
  }

  @Get("moves/:id")
  @Requires("finance", "view")
  async move(@Me() me: CurrentUser, @Param("id") id: string) {
    return show(me, await this.vouchers.get(id));
  }

  @Get("moves/:id/pdf")
  @Requires("finance", "view")
  async movePdf(@Me() me: CurrentUser, @Param("id") id: string, @Res() res: Response) {
    const { name, html } = await this.vouchers.pdf(id, hidden(me));
    sendPdf(res, name, await this.docs.pdf(html));
  }

  @Post("moves")
  @Requires("finance", "create")
  @Part("finance", "btnMoves", "btnPay", "btnPayroll") // the voucher form: cash moves, a bill paid, a reward paid
  async addMove(@Me() me: CurrentUser, @Body(new ZodPipe(NewMove)) body: NewMove) {
    const f = fixed(me);
    if (f.has("amount")) throw notYours(AMOUNT);
    // a field the person may not set starts empty
    const { party, ref, ...rest } = body;
    const input: NewMove = { ...rest, memo: f.has("memo") ? "" : body.memo, ...(party && !f.has("party") ? { party } : {}), ...(ref && !f.has("ref") ? { ref } : {}) };
    return show(me, await this.vouchers.create(me, input, this.run));
  }

  @Get("budget")
  @Requires("finance", "view")
  async budget(@Me() me: CurrentUser) {
    return show(me, await this.vouchers.budget());
  }

  // before budget/:accountId
  @Get("budget/export")
  @Requires("finance", "export")
  @Part("finance", "btnExport")
  async exportBudget(@Me() me: CurrentUser, @Res() res: Response) {
    const PERIOD: Record<string, string> = { month: "شهري", quarter: "ربع سنوي", year: "سنوي" };
    const money = !hidden(me).has("amount"); // a hidden «المبلغ»: no money columns at all
    await sendXlsx(res, "البادجت.xlsx", [
      { header: "الكود", value: (r) => r.code }, { header: "البند", value: (r) => r.name, width: 28 }, { header: "تحت", value: (r) => r.group, width: 20 },
      ...(money ? [{ header: "البادجت", value: (r: BudgetRow) => (r.budget ? Number(r.budget) : null) }] : []), { header: "الفترة", value: (r) => PERIOD[r.period] },
      ...(money ? [{ header: "اتصرف", value: (r: BudgetRow) => Number(r.spent) }, { header: "فاضل", value: (r: BudgetRow) => (r.left ? Number(r.left) : null) }, { header: "%", value: (r: BudgetRow) => r.pct }] : []),
      { header: "التنبيه %", value: (r) => r.alert }, { header: "المسؤول", value: (r) => r.owner?.name }, { header: "شغّال", value: (r) => (r.active ? "اه" : "لأ") },
    ], show(me, await this.vouchers.budgetRows()), "البادجت");
  }

  @Post("budget")
  @Requires("finance", "edit")
  @Part("finance", "btnEdit")
  newBudgetLine(@Me() me: CurrentUser, @Body(new ZodPipe(NewBudgetLine)) body: NewBudgetLine) {
    if (fixed(me).has("amount")) throw notYours(AMOUNT);
    return this.vouchers.newBudgetLine(me, body, this.run);
  }

  @Patch("budget/:accountId")
  @Requires("finance", "edit")
  @Part("finance", "btnEdit")
  setBudget(@Me() me: CurrentUser, @Param("accountId") accountId: string, @Body(new ZodPipe(BudgetPatch)) body: BudgetPatch) {
    const { budget, ...rest } = body; // a read-only «المبلغ» keeps the budget as it is
    return this.vouchers.setBudget(me, accountId, fixed(me).has("amount") || budget === undefined ? rest : { ...rest, budget }, this.run);
  }

  @Post("journal")
  @Requires("finance", "create")
  @Part("finance", "btnJournal")
  async manual(@Me() me: CurrentUser, @Body(new ZodPipe(ManualEntry)) body: ManualEntry) {
    if (fixed(me).has("amount")) throw notYours(AMOUNT);
    return show(me, await this.ledger.manual(me, fixed(me).has("memo") ? { ...body, memo: "" } : body, this.run));
  }

  /** M-07 (43): editing a posted manual entry is for whoever holds finance «approve». */
  @Put("journal/:id")
  @Requires("finance", "approve")
  @Part("finance", "btnPost") // re-posting a manual entry: the same «approve» as posting and closing
  async editManual(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(ManualEntry)) body: ManualEntry) {
    const f = fixed(me);
    const input = f.has("amount") || f.has("memo") ? keepFixedEntry(body, await this.ledger.entry(id), f) : body;
    return show(me, await this.ledger.editManual(me, id, input, this.run));
  }

  /** «اتراجع» on an automatic entry (client 2/12): the accountant's finance «edit». */
  @Put("journal/:id/reviewed")
  @Requires("finance", "edit")
  @Part("finance", "btnReview")
  async review(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(ReviewEntry)) body: ReviewEntry) {
    return show(me, await this.ledger.review(me, id, body.reviewed, this.run));
  }

  @Get("periods")
  @Requires("finance", "view")
  periods() {
    return this.ledger.periods();
  }

  @Post("periods/close")
  @Requires("finance", "approve")
  @Part("finance", "btnPost")
  closePeriod(@Me() me: CurrentUser, @Body(new ZodPipe(ClosePeriod)) body: ClosePeriod) {
    return this.ledger.closePeriod(me, body.kind, this.run);
  }

  /** «إقفال السنة» (client 29/11): the accountant (finance «approve», like closing a month). */
  @Get("years")
  @Requires("finance", "view")
  @Part("finance", "tabJournal")
  years() {
    return this.ledger.years();
  }

  @Post("years/close")
  @Requires("finance", "approve")
  @Part("finance", "btnPost")
  closeYear(@Me() me: CurrentUser, @Body(new ZodPipe(CloseYear)) body: CloseYear) {
    return this.ledger.closeYear(me, body.year, this.run);
  }

  /** «خزنة الدولار» (client 29/11). */
  @Get("usd")
  @Requires("finance", "view")
  @Part("finance", "tabCash")
  async usdBox(@Me() me: CurrentUser) {
    return show(me, await this.vouchers.usdBox());
  }

  @Post("usd")
  @Requires("finance", "create")
  @Part("finance", "btnMoves")
  addUsdMove(@Me() me: CurrentUser, @Body(new ZodPipe(NewUsdMove)) body: NewUsdMove) {
    if (fixed(me).has("amount")) throw notYours(AMOUNT);
    return this.vouchers.addUsdMove(me, body, this.run);
  }

  @Get("bills")
  @Requires("finance", "view")
  async billList(@Me() me: CurrentUser) {
    return show(me, await this.bills.list());
  }

  @Post("bills")
  @Requires("finance", "create")
  @Part("finance", "btnPay") // a new fixed bill is set up where it gets paid («create»)
  addBill(@Me() me: CurrentUser, @Body(new ZodPipe(NewBill)) body: NewBill) {
    if (fixed(me).has("amount")) throw notYours(AMOUNT);
    return this.bills.create(me, fixed(me).has("vendor") ? { ...body, vendor: "" } : body, this.run);
  }

  @Patch("bills/:id")
  @Requires("finance", "edit")
  @Part("finance", "btnEdit")
  toggleBill(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(z.object({ active: z.boolean() }))) body: { active: boolean }) {
    return this.bills.setActive(me, id, body.active, this.run);
  }

  @Post("bills/:id/skip")
  @Requires("finance", "create")
  @Part("finance", "btnPay")
  skipBill(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(SkipBill)) body: SkipBill) {
    return this.bills.skip(me, id, body, this.run);
  }

  @Get("statements/income")
  @Requires("finance", "view")
  async income(@Me() me: CurrentUser, @Query(new ZodPipe(IncomeQuery)) q: IncomeQuery) {
    return show(me, await this.ledger.income(q.range, periodOf(q)));
  }

  @Get("payroll")
  @Requires("finance", "view")
  async payrollView(@Me() me: CurrentUser) {
    return show(me, await this.payroll.view());
  }

  @Patch("payroll/day")
  @Requires("finance", "edit")
  @Part("finance", "btnEdit")
  payDay(@Me() me: CurrentUser, @Body(new ZodPipe(PayDay)) body: { day: number }) {
    return this.payroll.setPayDay(me, body.day, this.run);
  }

  @Put("payroll/advances/:userId")
  @Requires("finance", "create")
  @Part("finance", "btnPayroll")
  planAdvance(@Me() me: CurrentUser, @Param("userId") userId: string, @Body(new ZodPipe(AdvancePlan)) body: { amount: string }) {
    if (fixed(me).has("amount")) throw notYours(AMOUNT);
    return this.payroll.planAdvance(me, userId, body.amount, this.run);
  }

  /** Client 2/12: the accountant edits one figure of a person's line before paying (finance: edit; HR doesn't). */
  @Put("payroll/adjust/:userId/:field")
  @Requires("finance", "edit")
  @Part("finance", "btnEdit")
  payrollAdjust(@Me() me: CurrentUser, @Param("userId") userId: string, @Param("field", new ZodPipe(PayrollFieldParam)) field: PayrollField, @Body(new ZodPipe(PayrollAdjust)) body: PayrollAdjust) {
    if (fixed(me).has("amount")) throw notYours(AMOUNT);
    return this.payroll.adjust(me, userId, field, body, this.run);
  }

  @Post("payroll/run")
  @Requires("finance", "create")
  @Part("finance", "btnPayroll")
  payrollRun(@Me() me: CurrentUser, @Body(new ZodPipe(PayrollRunInput)) body: PayrollRunInput) {
    return this.payroll.run(me, body, this.run);
  }
}
