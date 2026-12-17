import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import type { BudgetPatch, BudgetRow, BudgetView, CashView, MoveEffect, MoveFilters, MoveSaved, MoveView, MovesView, NewBudgetLine, NewMove, NewUsdMove, UsdBoxView, UsdMoveView, RewardsQuery, RewardsView, OpsBonusQuery, OpsBonusView } from "@places/contracts";
import { quarterOfDay, periodChoices, ADVANCES_PARENT, accountWithParents, BUDGET_PERIODS, parentsByCode, CLIENTS_PARENT, CUSTODY_PARENT, monthOf, OTHER_REVENUE, VOUCHER_LABEL, budgetCrossed, budgetLevel, formatEGP, fromDecimal, localDate, periodStart, REFUND_LABEL, refundProblem, reversalLines, toDecimal, usdBalance, usdInPounds, usdMoveLines, usdMoveProblem, USD_SAFE_ACCOUNT, voucherLines, voucherProblem, type BudgetPeriod, type Piasters, type VoucherKind, type VoucherSides, REWARD_EXPENSE_PARENT, REWARD_EXPENSE_NAME, REWARD_LABEL, type RewardKind } from "@places/domain";
import { AuditService } from "../../core/audit/audit.service";
import { esc, layout } from "../../core/documents/documents.service";
import type { CurrentUser } from "../../core/auth/current-user.decorator";
import { NotificationsService } from "../../core/notifications/notifications.service";
import { LedgerService } from "./ledger.service";
import type { AccountRow, Tx } from "./ledger.repository";
import { VouchersRepository, type MoveRow } from "./vouchers.repository";
import { blankHidden } from "./hidden-fields";

const CASH_KINDS = new Set(["treasury", "bank", "wallet"]);
/** client 2/12: a pounds-only voucher on 11106 would move its book value without its dollars, so it moves from its own card. */
const USD_SAFE_ONLY = "خزنة الدولار بتتحرك من كارت «خزنة الدولار» بالمبلغ بالدولار وسعره";
/** Vouchers whose money leaves the company's safes («صرف» today); a transfer and a settlement stay inside. */
const MONEY_OUT = new Set(["pay", "advance", "custody", "payroll", "commission", "reward"]);
/** ايرادات النشاط الرئيسي (عمولات تسويق عقاري …), the chart's 41 */
const COMMISSION_REVENUE = "41";
const dec = (v: { toFixed(n: number): string } | null | undefined): Piasters => (v ? fromDecimal(v.toFixed(2)) : 0);
const day = (s: string) => new Date(`${s}T00:00:00Z`);
/** A client's own account (9.12): a sub-account of «عملاء» (113). */
const isClient = (a: AccountRow, accounts: AccountRow[]) => accounts.find((p) => p.id === a.parentId)?.code === CLIENTS_PARENT;
type Run = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;

/** The procurement chain's posting (10.2 → 9.3 `recordExpense`): a settled purchase becomes a payment voucher. */
export interface ExpenseInput { date?: string; fromId: string; accountId: string; amount: string; party: string; ref?: string; memo: string }

/**
 * M-07 · treasury vouchers (9.2 · 9.3 · 9.11) and the budget. Every voucher posts one balanced entry through
 * LedgerService.post() in the same transaction, is audited, and a payment that crosses its line's alert or budget
 * notifies the accountant (9.9).
 */
@Injectable()
export class VouchersService {
  constructor(
    private readonly ledger: LedgerService,
    private readonly repo: VouchersRepository,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  /** client 2/12 «مصروفات» by the period: what «مصروفات النهارده» counts (`cash().today.paid`), on the Cairo days from…to (both included). */
  async paidBetween(from: string, to: string): Promise<string> {
    return toDecimal(dec((await this.repo.outBetween(day(from), day(to), [...MONEY_OUT]))._sum.amount));
  }

  /** «الخزن والحركات» + «العهد والسلف» and the lists the voucher form needs. */
  async cash(): Promise<CashView> {
    const [{ accounts, balance }, custody, advances, people, budgets, today] = await Promise.all([
      this.ledger.balances(), this.repo.holders(CUSTODY_PARENT), this.repo.holders(ADVANCES_PARENT), this.repo.people(), this.repo.budgets(), this.repo.movesOn(day(localDate(new Date()))),
    ]);
    const parents = new Set(accounts.map((a) => a.parentId));
    const leaves = accounts.filter((a) => !parents.has(a.id));
    const bal = (id: string) => toDecimal(balance.get(id) ?? 0);
    const spent = await this.spent(budgets.map((b) => ({ accountId: b.accountId!, period: b.period as BudgetPeriod })));
    const left = (id: string) => { const b = budgets.find((x) => x.accountId === id && x.active && dec(x.budget)); return b ? toDecimal(dec(b.budget) - (spent.get(id) ?? 0)) : null; };
    const holder = (h: { id: string; code: string; name: string; holderId: string | null }) => ({ accountId: h.id, code: h.code, userId: h.holderId, name: h.name, balance: bal(h.id) });
    const sum = (kinds: Set<string>) => toDecimal(today.filter((m) => kinds.has(m.kind)).reduce((s, m) => s + dec(m.amount), 0));
    return {
      accounts: leaves.filter((a) => a.kind && CASH_KINDS.has(a.kind)).map((a) => ({ id: a.id, code: a.code, name: a.name, kind: a.kind!, balance: bal(a.id) })),
      custody: custody.map(holder), advances: advances.map(holder),
      today: { count: today.length, paid: sum(MONEY_OUT), received: sum(new Set(["receive"])) },
      expenses: leaves.filter((a) => a.code.startsWith("5")).map((a) => ({ id: a.id, code: a.code, name: a.name, left: left(a.id) })),
      revenues: leaves.filter((a) => a.code.startsWith(OTHER_REVENUE)).map((a) => ({ id: a.id, code: a.code, name: a.name })),
      // client 2/12: a receipt may come from any account (a loan, a partner, a client, a revenue…), the dollar safe excepted
      sources: leaves.filter((a) => a.code !== USD_SAFE_ACCOUNT).map((a) => {
        const p = accounts.find((x) => x.id === a.parentId);
        return { id: a.id, code: a.code, name: a.name, parent: p ? { id: p.id, code: p.code, name: p.name } : null };
      }),
      // Q3 «رد فلوس للعميل»: the clients' own accounts with money in their favour (below zero on a debit account)
      refunds: leaves.filter((a) => isClient(a, accounts) && (balance.get(a.id) ?? 0) < 0).map((a) => ({ id: a.id, code: a.code, name: a.name, credit: toDecimal(-(balance.get(a.id) ?? 0)) })),
      people,
    };
  }

  async create(me: CurrentUser, input: NewMove, run: Run): Promise<MoveSaved> {
    let crossed: { line: string; text: string; ownerId: string | null } | null = null;
    const saved = await run(async (tx) => {
      const r = await this.save(me, input, tx);
      crossed = r.crossed;
      return r.saved;
    });
    const c = crossed as { line: string; text: string; ownerId: string | null } | null;
    if (c) await this.notifications.notify({ event: "finance.budget", text: c.text, link: "/finance", ...(c.ownerId ? { userIds: [c.ownerId] } : {}) });
    return { ...saved, budget: c?.text ?? null };
  }

  /** 10.2 → finance: a settled purchase posts as a payment voucher inside the caller's transaction. */
  async recordExpense(me: CurrentUser, e: ExpenseInput, tx: Tx) {
    // `crossed`: the line passed its alert / budget with this payment — the caller tells the accountant after its commit (9.9)
    const r = await this.save(me, { kind: "pay", fromId: e.fromId, accountId: e.accountId, amount: e.amount, party: e.party, memo: e.memo, ...(e.date ? { date: e.date } : {}), ...(e.ref ? { ref: e.ref } : {}) }, tx);
    return { ...r.saved, crossed: r.crossed };
  }

  /** The «بند … وصل N%» notice `recordExpense` / `create` worked out, once the caller's transaction is committed. */
  async tellBudgetCrossed(crossed: { line: string; text: string; ownerId: string | null } | null) {
    if (crossed) await this.notifications.notify({ event: "finance.budget", text: crossed.text, link: "/finance", ...(crossed.ownerId ? { userIds: [crossed.ownerId] } : {}) });
  }

  /** 9.17 → a collected claim posts as a receive voucher on a commission revenue line (41…), inside the caller's transaction. */
  async recordClaimReceipt(me: CurrentUser, r: { toId: string; accountId: string; amount: string; party: string; ref: string; memo: string; date?: string | undefined }, tx: Tx) {
    return (await this.save(me, { kind: "receive", toId: r.toId, accountId: r.accountId, amount: r.amount, party: r.party, ref: r.ref, memo: r.memo, ...(r.date ? { date: r.date } : {}) }, tx, COMMISSION_REVENUE)).saved.move;
  }

  /** 5.3 (4 Nov): a deal's collection is a receive voucher into a safe / bank against the client's own account (113…), inside the caller's transaction. */
  async recordDealCollection(me: CurrentUser, r: { toId: string; clientAccountId: string; amount: string; party: string; ref: string; memo: string; date?: string | undefined }, tx: Tx) {
    return (await this.save(me, { kind: "receive", toId: r.toId, accountId: r.clientAccountId, amount: r.amount, party: r.party, ref: r.ref, memo: r.memo, ...(r.date ? { date: r.date } : {}) }, tx, CLIENTS_PARENT)).saved;
  }

  /**
   * 5.15 (M-07 «تعديل يدوي»): a deal collection's voucher takes the right amount — its entry is reversed and a new one
   * posted (both dated today), inside the caller's transaction. Taking money back out of the safe needs it to be there.
   */
  async correctDealCollection(me: CurrentUser, moveId: string, amount: Piasters, memo: string, tx: Tx): Promise<{ reversal: string; entry: string }> {
    const move = await this.repo.move(moveId, tx);
    if (!move || move.kind !== "receive" || !move.toId || !move.accountId) throw new BadRequestException("سند التحصيل ده مش موجود");
    const old = dec(move.amount), date = localDate(new Date());
    await this.ledger.lockBalances([move.toId], tx);
    if (amount < old) {
      const { accounts, balance } = await this.ledger.balances(tx);
      const left = balance.get(move.toId) ?? 0;
      if (left < old - amount) throw new BadRequestException(`الرصيد في ${accounts.find((a) => a.id === move.toId)?.name ?? ""} (${formatEGP(left)}) مش كفاية`);
    }
    const sides = (v: Piasters): VoucherSides => ({ to: move.toId!, account: move.accountId!, amount: v });
    const reversal = await this.ledger.post(me, { date, nature: `عكس ${VOUCHER_LABEL.receive}`, source: "reversal", sourceId: move.entryId, memo: `${memo} · عكس MV-${move.no}`, lines: reversalLines(voucherLines("receive", sides(old))) }, tx);
    const entry = await this.ledger.post(me, { date, nature: VOUCHER_LABEL.receive, source: "voucher", memo, lines: voucherLines("receive", sides(amount)) }, tx);
    await this.repo.correctMove(move.id, { amount: toDecimal(amount), entryId: entry.id }, tx);
    await this.ledger.linkEntry(entry.id, move.id, tx);
    await this.audit.record({ module: "finance", entity: "TreasuryMove", entityId: move.id, action: "correct", userId: me.id,
      before: { amount: toDecimal(old), entry: move.entryId }, after: { no: `MV-${move.no}`, amount: toDecimal(amount), reversal: reversal.no, entry: entry.no, memo } }, tx);
    return { reversal: reversal.no, entry: entry.no };
  }

  /**
   * 9.15 (4 Nov tree): «صرف عمولة سيلز» from a safe / bank — Dr the salesperson's own 21103 account, Cr the safe — inside
   * the caller's transaction (the deals module checks what's due). Same checks as a payment: a cash leaf with enough in it.
   */
  async recordCommissionPayout(me: CurrentUser, p: { fromId: string; accountId: string; amount: Piasters; party: string; partyId: string; ref?: string; memo: string; date?: string | undefined }, tx: Tx) {
    const date = p.date ?? localDate(new Date());
    if (date > localDate(new Date())) throw new BadRequestException("مينفعش تاريخ بعد النهارده");
    await this.ledger.lockBalances([p.fromId], tx);
    const { accounts, balance } = await this.ledger.balances(tx);
    const from = accounts.find((a) => a.id === p.fromId);
    if (!from || !from.kind || !CASH_KINDS.has(from.kind) || accounts.some((a) => a.parentId === from.id)) throw new BadRequestException("اختار الخزنة / البنك");
    if (from.code === USD_SAFE_ACCOUNT) throw new BadRequestException(USD_SAFE_ONLY);
    const sides: VoucherSides = { from: from.id, account: p.accountId, amount: p.amount };
    const problem = voucherProblem("pay", sides, { from: balance.get(from.id) ?? 0, fromName: from.name });
    if (problem) throw new BadRequestException(problem);
    const entry = await this.ledger.post(me, { date, nature: VOUCHER_LABEL.commission, source: "voucher", memo: p.memo, lines: voucherLines("pay", sides) }, tx);
    const move = await this.repo.createMove({ kind: "commission", date: day(date), fromId: from.id, toId: null, accountId: p.accountId, expenseId: null, amount: toDecimal(p.amount),
      spent: null, returned: null, party: p.party, partyId: p.partyId, ref: p.ref ?? null, memo: p.memo, entryId: entry.id, createdById: me.id }, tx);
    await this.ledger.linkEntry(entry.id, move.id, tx);
    await this.audit.record({ module: "finance", entity: "TreasuryMove", entityId: move.id, action: "create", userId: me.id,
      after: { no: `MV-${move.no}`, kind: "commission", date, amount: toDecimal(p.amount), from: from.code, party: p.party, ref: p.ref, entry: entry.no } }, tx);
    return { id: move.id, no: `MV-${move.no}`, entry: entry.no };
  }

  /** The commission revenue lines a collected claim can go to. */
  async commissionLines() {
    const { accounts } = await this.ledger.balances();
    const parents = new Set(accounts.map((a) => a.parentId));
    return accounts.filter((a) => a.code.startsWith(COMMISSION_REVENUE) && !parents.has(a.id)).map((a) => ({ id: a.id, code: a.code, name: a.name }));
  }

  private async save(me: CurrentUser, input: NewMove, tx: Tx, revenue: string | null = null): Promise<{ saved: Omit<MoveSaved, "budget">; crossed: { line: string; text: string; ownerId: string | null } | null }> {
    const kind = input.kind as VoucherKind;
    const date = input.date ?? localDate(new Date());
    if (date > localDate(new Date())) throw new BadRequestException("مينفعش تاريخ بعد النهارده");
    // the safe the money leaves, and the custody a settlement draws down: both are checked against their balance
    // (a refund draws down the client's account too: two at once can't both pass on the same credit; so may a person's
    // receipt, whose source can be another safe — a claim's or a deal's never is)
    await this.ledger.lockBalances([input.fromId, kind === "settle" || kind === "pay" || (kind === "receive" && !revenue) ? input.accountId : undefined], tx);
    const { accounts, balance } = await this.ledger.balances(tx);
    const parents =new Set(accounts.map((a) => a.parentId));
    const leaf = (id: string | undefined, label: string, ok: (a: AccountRow) => boolean): AccountRow => {
      const a = id ? accounts.find((x) => x.id === id) : undefined;
      if (!a) throw new BadRequestException(`اختار ${label}`);
      if (parents.has(a.id) || !ok(a)) throw new BadRequestException(`«${a.name}» مينفعش يبقى ${label}`);
      return a;
    };
    const cash = (id: string | undefined, label: string) => {
      const a = leaf(id, label, (x) => !!x.kind && CASH_KINDS.has(x.kind));
      if (a.code === USD_SAFE_ACCOUNT) throw new BadRequestException(USD_SAFE_ONLY);
      return a;
    };
    const amount = input.amount ? fromDecimal(input.amount) : 0;

    let from: AccountRow | undefined, to: AccountRow | undefined, account: AccountRow | undefined, expense: AccountRow | undefined;
    let party = input.party?.trim() ?? "", partyId: string | undefined;
    if (kind === "pay") { from = cash(input.fromId, "الخزنة / البنك"); account = leaf(input.accountId, "نوع المصروف", (a) => a.code.startsWith("5") || isClient(a, accounts)); }
    const refund = kind === "pay" && !!account && isClient(account, accounts);
    // a person's receipt takes any account but the safe itself and the dollar safe (client 2/12); a claim or a deal's
    // collection still passes its own family (41… / 113…)
    if (kind === "receive") {
      to = cash(input.toId, "الخزنة / البنك");
      account = leaf(input.accountId, "المصدر", (a) => (revenue ? a.code.startsWith(revenue) : a.code !== USD_SAFE_ACCOUNT));
      if (account.id === to.id) throw new BadRequestException("المصدر لازم يبقى حساب غير الخزنة نفسها");
      // money from another safe / bank / wallet is really a transfer out of it: like a transfer, it can't go below zero
      const left = balance.get(account.id) ?? 0;
      if (account.kind && CASH_KINDS.has(account.kind) && left < amount) throw new BadRequestException(`الرصيد في ${account.name} (${formatEGP(left)}) مش كفاية`);
    }
    if (kind === "transfer") { from = cash(input.fromId, "الخزنة اللي هيتحوّل منها"); to = cash(input.toId, "الخزنة اللي هيتحوّل لها"); party = party || "تحويل داخلي"; }
    if (kind === "advance" || kind === "custody") {
      from = cash(input.fromId, "الخزنة / البنك");
      const person = input.partyId ? await this.repo.person(input.partyId, tx) : null;
      if (!person) throw new BadRequestException(kind === "advance" ? "اختار الموظف" : "اختار العهدة مع مين");
      account = await this.ledger.holderAccount(me, kind === "advance" ? ADVANCES_PARENT : CUSTODY_PARENT, person, tx);
      party = person.name; partyId = person.userId;
    }
    // client 14/12 «صرف مكافأة»: to one employee, for a kind of reward, against «مكافآت وحوافز» (opened under 52 the first time)
    let rewardPeriod: string | null = null;
    if (kind === "reward") {
      from = cash(input.fromId, "الخزنة / البنك");
      const person = input.partyId ? await this.repo.person(input.partyId, tx) : null;
      if (!person) throw new BadRequestException("اختار الموظف");
      if (!input.rewardKind) throw new BadRequestException("اختار نوع المكافأة");
      if (input.rewardKind === "ops") rewardPeriod = input.rewardPeriod ?? quarterOfDay(date);
      account = await this.ledger.namedAccount(me, REWARD_EXPENSE_PARENT, REWARD_EXPENSE_NAME, tx);
      party = person.name; partyId = person.userId;
    }
    const spent = input.spent ? fromDecimal(input.spent) : 0, returned = input.returned ? fromDecimal(input.returned) : 0;
    if (kind === "settle") {
      account = leaf(input.accountId, "العهدة", (a) => accounts.find((p) => p.id === a.parentId)?.code === CUSTODY_PARENT);
      if (spent) expense = leaf(input.expenseId, "البند اللي اتصرف عليه", (a) => a.code.startsWith("5"));
      if (returned) to = cash(input.toId, "الخزنة اللي رجعلها");
      party = account.name;
    }
    if (!party) throw new BadRequestException("اكتب اسم اللي هيستلم الفلوس");
    // a recurring bill (9.16): once a month, paid or skipped
    if (input.billId) await this.ledger.lock(`bill:${input.billId}`, tx); // paid / skipped twice at once: the second sees the first
    const bill = input.billId ? await this.repo.bill(input.billId, tx) : null;
    if (input.billId) {
      if (!bill || kind !== "pay") throw new BadRequestException("الفاتورة مش موجودة");
      const done = bill.months.find((m) => m.month === monthOf(date));
      if (done) throw new BadRequestException(done.status === "paid" ? "الفاتورة دي اتصرفت الشهر ده" : "الفاتورة دي اتأجلت الشهر ده");
    }

    const sides: VoucherSides = { amount, spent, returned, ...(from ? { from: from.id } : {}), ...(to ? { to: to.id } : {}), ...(account ? { account: account.id } : {}), ...(expense ? { expense: expense.id } : {}) };
    const problem = voucherProblem(kind, sides, { ...(from ? { from: balance.get(from.id) ?? 0, fromName: from.name } : {}), ...(kind === "settle" && account ? { custody: balance.get(account.id) ?? 0 } : {}) });
    if (problem) throw new BadRequestException(problem);
    const refused = refund ? refundProblem(balance.get(account!.id) ?? 0, amount) : null;
    if (refused) throw new BadRequestException(refused);
    const total = kind === "settle" ? spent + returned : amount;

    // the budget before this voucher (only payments and the spent part of a settlement touch an expense line)
    const line = kind === "pay" && !refund ? account : expense;
    const bud = line ? await this.repo.budgetOf(line.id, tx) : null;
    const budBefore = bud && bud.active && dec(bud.budget) ? (await this.spent([{ accountId: line!.id, period: bud.period as BudgetPeriod }], tx)).get(line!.id) ?? 0 : null;

    const entry = await this.ledger.post(me, { date, nature: refund ? REFUND_LABEL : VOUCHER_LABEL[kind], source: "voucher", memo: input.memo, lines: voucherLines(kind, sides) }, tx);
    const move = await this.repo.createMove({
      kind, date: day(date), fromId: from?.id ?? null, toId: to?.id ?? null, accountId: account?.id ?? null, expenseId: expense?.id ?? null,
      amount: toDecimal(total), spent: kind === "settle" ? toDecimal(spent) : null, returned: kind === "settle" ? toDecimal(returned) : null,
      party, partyId: partyId ?? null, rewardKind: kind === "reward" ? input.rewardKind ?? null : null, rewardPeriod, ref: input.ref || null, memo: input.memo, entryId: entry.id, createdById: me.id,
    }, tx);
    await this.ledger.linkEntry(entry.id, move.id, tx);
    if (bill) await this.repo.markBill({ billId: bill.id, month: monthOf(date), status: "paid", moveId: move.id, byId: me.id }, tx);
    await this.audit.record({ module: "finance", entity: "TreasuryMove", entityId: move.id, action: "create", userId: me.id,
      after: { no: `MV-${move.no}`, kind, date, amount: toDecimal(total), from: from?.code, to: to?.code, account: account?.code, party, entry: entry.no, ...(refund ? { refund: true } : {}), ...(kind === "reward" ? { rewardKind: input.rewardKind } : {}) } }, tx);

    // «الأثر على شجرة الحسابات»: before → after for every account the entry touched
    const after = (await this.ledger.balances(tx)).balance;
    const touched = [from, to, account, expense].filter((a): a is AccountRow => !!a);
    const effect: MoveEffect[] = touched.map((a) => ({ code: a.code, name: a.name, before: toDecimal(balance.get(a.id) ?? 0), after: toDecimal(after.get(a.id) ?? 0) }));

    let crossed: { line: string; text: string; ownerId: string | null } | null = null;
    if (bud && budBefore !== null && line) {
      const b = dec(bud.budget), now = budBefore + (kind === "pay" ? amount : spent);
      const c = budgetCrossed(budBefore, now, b, bud.alert);
      if (c === "over") crossed = { line: line.name, ownerId: bud.ownerId, text: `بند «${line.name}» عدّى البادجت: اتصرف ${formatEGP(now)} من ${formatEGP(b)}` };
      if (c === "alert") crossed = { line: line.name, ownerId: bud.ownerId, text: `بند «${line.name}» وصل ${Math.round((now * 100) / b)}% من البادجت · فاضل ${formatEGP(b - now)}` };
    }
    return { saved: { move: this.view(move, entry.no, me.name), effect }, crossed };
  }

  /**
   * Client 14/12: «بونص الأوبريشن» — everyone with a fixed quarterly bonus on their file, what was paid against the
   * quarter (operations-bonus vouchers that name it), and what's still due.
   */
  async opsBonus(q: OpsBonusQuery): Promise<OpsBonusView> {
    const periods = periodChoices(new Date(), 0); // Q4 2025 up to this quarter, latest first
    const period = q.period ?? quarterOfDay(localDate(new Date()));
    const [people, paid] = await Promise.all([this.repo.quarterBonusPeople(), this.repo.opsBonusPaid(period)]);
    const paidBy = new Map<string, Piasters>();
    for (const m of paid) if (m.partyId) paidBy.set(m.partyId, (paidBy.get(m.partyId) ?? 0) + fromDecimal(m.amount.toFixed(2)));
    const rows = people.map((p) => {
      const amount = fromDecimal(p.quarterBonus.toFixed(2)), got = paidBy.get(p.userId) ?? 0;
      return { userId: p.userId, name: p.name, department: p.department, amount, paid: got, left: Math.max(0, amount - got) };
    });
    const sum = (k: "amount" | "paid" | "left") => toDecimal(rows.reduce((s, r) => s + r[k], 0));
    return {
      period, periods, total: sum("amount"), paid: sum("paid"), left: sum("left"),
      people: rows.map((r) => ({ ...r, amount: toDecimal(r.amount), paid: toDecimal(r.paid), left: toDecimal(r.left) })),
    };
  }

  /**
   * Client 14/12 (Ahmed Ashraf): every reward of a year — each «صرف مكافأة» voucher, and each approved month's KPI reward
   * paid with the salary (11.6) — per employee and kind, filtered by employee and kind.
   */
  async rewards(q: RewardsQuery): Promise<RewardsView> {
    const year = q.year ?? Number(localDate(new Date()).slice(0, 4));
    const [vouchers, approvals, employees] = await Promise.all([this.repo.rewardMoves(day(`${year}-01-01`), day(`${year}-12-31`)), this.repo.kpiApprovals(year), this.repo.employeesByUser()]);
    const nameOf = new Map(employees.map((e) => [e.userId, e.name]));
    type Item = RewardsView["items"][number];
    const all: Item[] = [
      ...vouchers.map((m): Item => ({ id: m.id, date: m.date.toISOString().slice(0, 10), userId: m.partyId ?? "", name: m.party, kind: (m.rewardKind ?? "other") as RewardKind, amount: m.amount.toFixed(2), memo: m.memo, no: `MV-${m.no}` })),
      ...approvals.flatMap((a) => (Array.isArray(a.lines) ? a.lines : []).flatMap((l): Item[] => {
        const line = l as { userId?: unknown; kpi?: unknown };
        if (typeof line.userId !== "string" || typeof line.kpi !== "string" || !(fromDecimal(line.kpi) > 0)) return [];
        return [{ id: `kpi:${a.month}:${line.userId}`, date: `${a.month}-01`, userId: line.userId, name: nameOf.get(line.userId) ?? "—", kind: "kpi", amount: line.kpi, memo: `${REWARD_LABEL.kpi} · ${a.month}`, no: null }];
      })),
    ];
    const items = all.filter((x) => (!q.userId || x.userId === q.userId) && (!q.kind || x.kind === q.kind)).sort((a, b) => b.date.localeCompare(a.date));
    const people = new Map<string, { userId: string; name: string; total: Piasters; byKind: Map<string, Piasters> }>();
    for (const x of items) {
      const p = people.get(x.userId) ?? { userId: x.userId, name: x.name, total: 0, byKind: new Map() };
      const v = fromDecimal(x.amount);
      p.total += v; p.byKind.set(x.kind, (p.byKind.get(x.kind) ?? 0) + v);
      people.set(x.userId, p);
    }
    return {
      year, items, total: toDecimal(items.reduce((s, x) => s + fromDecimal(x.amount), 0)),
      people: [...people.values()].sort((a, b) => b.total - a.total).map((p) => ({ userId: p.userId, name: p.name, total: toDecimal(p.total), byKind: Object.fromEntries([...p.byKind].map(([k, v]) => [k, toDecimal(v)])) })),
      employees: employees.map((e) => ({ userId: e.userId, name: e.name })).sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  /**
   * «خزنة الدولار» (client 29/11 · 2/12): account 11106. Its dollars are its movements (Σ in − Σ out, the owners'
   * dashboard «رصيد الدولار»); each one since 2/12 also posted its pounds (dollars × the day's rate) on 11106.
   * Contract installments in dollars aren't added: they aren't journaled and name no safe (M-11 7.2).
   */
  async usdBox(): Promise<UsdBoxView> {
    const moves = await this.repo.usdMoves();
    const [names, nos] = await Promise.all([this.repo.names([...new Set(moves.map((m) => m.createdById))]), this.repo.entryNo(moves.flatMap((m) => (m.entryId ? [m.entryId] : [])))]);
    const by = new Map(names.map((n) => [n.userId, n.name])), no = new Map(nos.map((n) => [n.id, `JV-${n.no}`]));
    return {
      balance: toDecimal(usdBalance(moves.map((m) => ({ direction: m.direction as UsdMoveView["direction"], amount: dec(m.amount) })))),
      moves: moves.map((m) => ({
        id: m.id, date: m.date.toISOString().slice(0, 10), direction: m.direction as UsdMoveView["direction"], amount: m.amount.toFixed(2), note: m.note, by: by.get(m.createdById) ?? "",
        rate: m.rate?.toString() ?? null, egp: m.rate ? toDecimal(usdInPounds(dec(m.amount), m.rate.toFixed(4))) : null,
        counter: m.counter ? `${m.counter.code} · ${m.counter.name}` : null, entry: m.entryId ? no.get(m.entryId) ?? null : null,
      })),
    };
  }

  /**
   * client 2/12: a dollar movement posts one balanced pounds entry between 11106 and the account the accountant picks
   * («وارد» Dr 11106 / Cr it, «صادر» the other way round), at dollars × the day's rate, in one transaction with the
   * movement and its audit. No more dollars out than the safe holds; buying dollars from a safe needs its pounds.
   */
  async addUsdMove(me: CurrentUser, input: NewUsdMove, run: Run): Promise<UsdBoxView> {
    if (input.date > localDate(new Date())) throw new BadRequestException("مينفعش تاريخ بعد النهارده");
    await run(async (tx) => {
      await this.ledger.lock("usd-box", tx); // two «صرف» at once would both see the same balance
      await this.ledger.lockBalances([input.counterId], tx);
      const moves = await this.repo.usdMoves(tx);
      const amount = fromDecimal(input.amount);
      const problem = usdMoveProblem(usdBalance(moves.map((m) => ({ direction: m.direction as UsdMoveView["direction"], amount: dec(m.amount) }))), { direction: input.direction, amount });
      if (problem) throw new BadRequestException(problem);
      const { accounts, balance } = await this.ledger.balances(tx);
      const safe = accounts.find((a) => a.code === USD_SAFE_ACCOUNT);
      const counter = accounts.find((a) => a.id === input.counterId);
      if (!safe) throw new BadRequestException("الحساب مش موجود");
      if (!counter || counter.id === safe.id || accounts.some((a) => a.parentId === counter.id)) throw new BadRequestException("اختار الحساب التاني");
      const egp = usdInPounds(amount, input.rate);
      if (input.direction === "in" && counter.kind && CASH_KINDS.has(counter.kind)) {
        const short = voucherProblem("pay", { from: counter.id, amount: egp }, { from: balance.get(counter.id) ?? 0, fromName: counter.name });
        if (short) throw new BadRequestException(short);
      }
      const entry = await this.ledger.post(me, { date: input.date, nature: input.direction === "in" ? "وارد خزنة الدولار" : "صادر خزنة الدولار", source: "usd", memo: input.note,
        lines: usdMoveLines(input.direction, safe.id, counter.id, egp) }, tx);
      const m = await this.repo.createUsdMove({ date: day(input.date), direction: input.direction, amount: input.amount, note: input.note, rate: input.rate, counterId: counter.id, entryId: entry.id, createdById: me.id }, tx);
      await this.ledger.linkEntry(entry.id, m.id, tx);
      await this.audit.record({ module: "finance", entity: "UsdMove", entityId: m.id, action: "create", userId: me.id,
        after: { date: input.date, direction: input.direction, amount: input.amount, rate: input.rate, egp: toDecimal(egp), counter: counter.code, entry: entry.no, note: input.note } }, tx);
    });
    return this.usdBox();
  }

  async list(f: MoveFilters): Promise<MovesView> {
    const [rows, total] = await this.repo.moves(f);
    return { items: await this.views(rows), total, page: f.page, pageSize: f.pageSize };
  }

  async get(id: string): Promise<MoveView> {
    const m = await this.repo.move(id);
    if (!m) throw new NotFoundException("الحركة مش موجودة");
    return (await this.views([m]))[0]!;
  }

  /** «اطبع السند» as a PDF (12.12: with the stamp and signature): the voucher's fields and its journal entry. */
  async pdf(id: string, hidden: ReadonlySet<string> = new Set(), extra = ""): Promise<{ name: string; html: string }> {
    // M-09: a hidden field is blank here too, and its row left out
    const m = blankHidden(await this.get(id), hidden);
    const e = blankHidden(await this.ledger.entry(m.entry.id), hidden);
    const parents = parentsByCode((await this.ledger.chart()).roots); // client 2/12: each account under its parents
    const acc = (a: { code: string; name: string } | null) => (a ? accountWithParents(a, parents) : "");
    const amt = (s: string) => (s && fromDecimal(s) ? formatEGP(fromDecimal(s)) : "");
    const kv = ([["التاريخ", m.date], ["المبلغ", amt(m.amount)], ["قيد اليومية", `${m.entry.no} · ${m.label}`],
      ["رقم الفاتورة / المرجع", m.ref ?? ""], ["من", acc(m.from)], ["لـ", acc(m.to)], ["الطرف", m.party], ["الحساب", acc(m.account)],
      ["البيان", m.memo], ["سجّله", m.by]] as [string, string][]).filter(([, v]) => v);
    return { name: `${m.label} ${m.no}.pdf`, html: layout(`${m.label} ${m.no}`, `<h1>Places · ${esc(m.label)} <span class="num">${esc(m.no)}</span></h1>
      <table><tbody>${kv.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join("")}</tbody></table>
      <h2>قيد اليومية ${esc(m.entry.no)}</h2>
      <table><thead><tr><th>الحساب</th><th>مدين</th><th>دائن</th></tr></thead><tbody>${e.lines.map((l) => `<tr><td>${esc(acc(l))}</td><td>${esc(amt(l.debit))}</td><td>${esc(amt(l.credit))}</td></tr>`).join("")}</tbody></table>${extra}`) };
  }

  private async views(rows: MoveRow[]): Promise<MoveView[]> {
    const [nos, names] = await Promise.all([this.repo.entryNo(rows.map((r) => r.entryId)), this.ledgerNames(rows.map((r) => r.createdById))]);
    return rows.map((r) => this.view(r, `JV-${nos.find((n) => n.id === r.entryId)?.no ?? ""}`, names.get(r.createdById) ?? ""));
  }

  private async ledgerNames(ids: string[]) {
    return new Map((await this.repo.people()).filter((p) => ids.includes(p.userId)).map((p) => [p.userId, p.name]));
  }

  private view(m: MoveRow, entryNo: string, by: string): MoveView {
    const k = m.kind as VoucherKind;
    return {
      id: m.id, no: `MV-${m.no}`, kind: k, label: VOUCHER_LABEL[k] ?? k, date: m.date.toISOString().slice(0, 10), amount: toDecimal(dec(m.amount)),
      spent: m.spent ? toDecimal(dec(m.spent)) : null, returned: m.returned ? toDecimal(dec(m.returned)) : null,
      from: m.from, to: m.to, account: m.account, party: m.party, ref: m.ref, memo: m.memo, by, entry: { id: m.entryId, no: entryNo },
    };
  }

  /* ---- the budget (9.2) ---- */

  /** What each line spent inside its own period (an expense's balance moves = debit − credit). */
  private async spent(lines: { accountId: string; period: BudgetPeriod }[], tx?: Tx): Promise<Map<string, Piasters>> {
    const today = localDate(new Date()), out = new Map<string, Piasters>();
    for (const period of BUDGET_PERIODS) {
      const ids = lines.filter((l) => l.period === period).map((l) => l.accountId);
      if (!ids.length) continue;
      for (const s of await this.repo.sumsSince(ids, day(periodStart(period, today)), tx)) out.set(s.accountId, dec(s._sum.debit) - dec(s._sum.credit));
    }
    return out;
  }

  async budget(): Promise<BudgetView> {
    const [{ accounts }, lines, people] = await Promise.all([this.ledger.balances(), this.repo.budgets(), this.repo.people()]);
    const person = (id: string | null | undefined) => (id ? people.find((p) => p.userId === id) ?? null : null);
    const parents = new Set(accounts.map((a) => a.parentId));
    const leaves = accounts.filter((a) => a.code.startsWith("5") && !parents.has(a.id));
    const spent = await this.spent(leaves.map((a) => ({ accountId: a.id, period: (lines.find((l) => l.accountId === a.id)?.period ?? "month") as BudgetPeriod })));
    const group = (code: string) => accounts.find((a) => a.code === code.slice(0, 2))?.name ?? "";
    const rows = leaves.map((a) => {
      const l = lines.find((x) => x.accountId === a.id), b = l ? dec(l.budget) : 0, sp = spent.get(a.id) ?? 0, on = l?.active ?? true;
      return { accountId: a.id, code: a.code, name: a.name, group: group(a.code), budget: b ? toDecimal(b) : null, period: l?.period ?? "month", alert: l?.alert ?? 80, active: on, owner: person(l?.ownerId),
        spent: toDecimal(sp), left: b ? toDecimal(b - sp) : null, pct: b ? Math.round((sp * 100) / b) : 0, level: on ? budgetLevel(sp, b, l?.alert ?? 80) : ("" as const) };
    });
    const live = rows.filter((r) => r.active && r.budget);
    const tb = live.reduce((s, r) => s + fromDecimal(r.budget!), 0), ts = live.reduce((s, r) => s + fromDecimal(r.spent), 0);
    return { rows, totals: { budget: toDecimal(tb), spent: toDecimal(ts), left: toDecimal(tb - ts), alerts: live.filter((r) => r.level === "warn" || r.level === "bad").length }, people };
  }

  /** «بند جديد بالبادجت بتاعه» (9.9): a sub-account under 52 / 53 with its budget, in one transaction. */
  async newBudgetLine(me: CurrentUser, input: NewBudgetLine, run: Run) {
    if (fromDecimal(input.budget) < 0) throw new BadRequestException("البادجت مايبقاش بالسالب"); // before any account is opened
    return run(async (tx) => {
      const account = await this.ledger.subAccount(me, input.parent, input.name, tx);
      // the same transaction: a refused budget leaves no account behind
      return this.setBudget(me, account.id, { budget: input.budget, period: input.period, alert: input.alert, ...(input.ownerId ? { ownerId: input.ownerId } : {}) }, (fn) => fn(tx));
    });
  }

  /** The budget page as rows for «تصدير Excel». */
  async budgetRows(): Promise<BudgetRow[]> {
    return (await this.budget()).rows;
  }

  async setBudget(me: CurrentUser, accountId: string, patch: BudgetPatch, run: Run) {
    return run(async (tx) => {
      const { accounts } = await this.ledger.balances(tx);
      const a = accounts.find((x) => x.id === accountId);
      if (!a || !a.code.startsWith("5") || accounts.some((x) => x.parentId === a.id)) throw new BadRequestException("البادجت بيتحط على حساب مصروف فرعي");
      if (patch.budget && fromDecimal(patch.budget) < 0) throw new BadRequestException("البادجت مايبقاش بالسالب");
      const before = await this.repo.budgetOf(a.id, tx);
      const data = { ...(patch.budget !== undefined ? { budget: patch.budget } : {}), ...(patch.period ? { period: patch.period } : {}), ...(patch.alert ? { alert: patch.alert } : {}), ...(patch.active !== undefined ? { active: patch.active } : {}), ...(patch.ownerId !== undefined ? { ownerId: patch.ownerId } : {}) };
      const kind = a.code.startsWith("52") ? "admin" : a.code.startsWith("53") ? "selling" : "other";
      const saved = await this.repo.upsertBudget(a.id, `${a.code} · ${a.name}`, kind, data, tx);
      await this.audit.record({ module: "finance", entity: "BudgetLine", entityId: saved.id, action: before ? "update" : "create", userId: me.id,
        before: before ? { budget: toDecimal(dec(before.budget)), period: before.period, alert: before.alert, active: before.active, ownerId: before.ownerId } : null,
        after: { account: a.code, budget: toDecimal(dec(saved.budget)), period: saved.period, alert: saved.alert, active: saved.active, ownerId: saved.ownerId } }, tx);
      return { accountId: a.id };
    });
  }
}
