import { z } from "zod";
import { PAYROLL_FIELDS, type PayrollField } from "@places/domain";
import { PeriodQuery } from "./period.ts";
import { CalendarDay, Id, Money, Page } from "./common.ts";

/** M-07 · the chart of accounts (9.1) and the journal (9.5). */

export interface AccountNode {
  id: string; code: string; name: string; nature: "dr" | "cr"; kind: string | null; fixed: boolean;
  /** live balance in the account's direction (a parent = the sum of its children) */
  balance: string;
  /** can it be removed: added later, no movements, no sub-accounts */
  removable: boolean;
  /** «خزنة الدولار» (11106, client 2/12): its dollars, next to its pounds book value */
  usd?: string;
  children: AccountNode[];
}
export interface ChartView {
  roots: AccountNode[];
  /** assets = liabilities + equity (the year's result included), shown above the tree */
  check: { assets: string; liabilities: string; equity: string; balanced: boolean };
}

/** «حساب جديد في الشجرة»: under which account, its name, and an optional opening balance with its other side. */
export const NewAccount = z.object({
  parentId: Id,
  name: z.string().trim().min(2, "اكتب اسم الحساب").max(120),
  kind: z.enum(["treasury", "bank", "wallet"]).optional(),
  opening: Money.optional(),
  /** the other side of the opening entry (default: retained earnings 33) */
  counterId: Id.optional(),
  date: CalendarDay.optional(),
});
export type NewAccount = z.infer<typeof NewAccount>;

/** `usd` / `usdBalance`: «خزنة الدولار» only (client 2/12) — the line's dollars (+ in, − out) and the dollars after it. */
export interface LedgerLineView { entryId: string; no: string; date: string; nature: string; memo: string; debit: string; credit: string; balance: string; usd?: string; usdBalance?: string }
/** «المصروفات المستحقة» (client 2/12): 211's balance on `asOf`, by its sub-accounts, each with its people. */
export interface AccruedLine { id: string; code: string; name: string; balance: string }
export interface AccruedView { asOf: string; balance: string; groups: (AccruedLine & { items: AccruedLine[] })[] }
export interface AccountLedger { account: { id: string; code: string; name: string; path: string[]; nature: "dr" | "cr" }; balance: string; lines: LedgerLineView[] }
/** 9.7 drill-down: an income statement line opens its account for the statement's period only (days inclusive). */
export const LedgerQuery = z.object({ from: CalendarDay.optional(), to: CalendarDay.optional() });
export type LedgerQuery = z.infer<typeof LedgerQuery>;

/**
 * Client 17/12 «Cost Center»: one expense (an account under 5, with its sub-accounts) or all of them, for any period, and
 * the person who spent it (the voucher's recipient, or the custody's holder) — without going through the chart.
 */
export const ExpenseStatementQuery = z.object({ accountId: Id.optional(), from: CalendarDay.optional(), to: CalendarDay.optional(), person: Id.optional() });
export type ExpenseStatementQuery = z.infer<typeof ExpenseStatementQuery>;
export interface ExpenseStatementLine { entryId: string; no: string; date: string; account: { code: string; name: string }; person: string; memo: string; amount: string }
export interface ExpenseStatement {
  lines: ExpenseStatementLine[]; total: string;
  options: { accounts: { id: string; code: string; name: string }[]; people: { id: string; name: string }[] };
}

export interface EntryLineView { accountId: string; code: string; name: string; path: string[]; debit: string; credit: string }
/** `auto`: the system posted it (client 2/12), with `reason` = the step that made it (the memo says the rest), and the accountant's «اتراجع» mark. */
export interface EntryView { id: string; no: string; date: string; nature: string; source: string; sourceId: string | null; memo: string; by: string; lines: EntryLineView[]; debit: string; credit: string;
  auto: boolean; reason: string | null; reviewedBy: string | null; reviewedAt: string | null }
export interface JournalView { items: EntryView[]; total: number; page: number; pageSize: number; totals: { debit: string; credit: string; balanced: boolean } }

export const JournalFilters = Page.extend({
  from: CalendarDay.optional(), to: CalendarDay.optional(),
  accountId: Id.optional(),
  q: z.string().trim().max(80).optional(),
  // «القيود الأوتوماتيك» and «لسه ماتراجعش» (client 2/12)
  auto: z.enum(["true", "false"]).transform((v) => v === "true").optional(), // query text: "false" means false
  unreviewed: z.enum(["true", "false"]).transform((v) => v === "true").optional(),
});
export type JournalFilters = z.infer<typeof JournalFilters>;
export const ReviewEntry = z.object({ reviewed: z.boolean() });
export type ReviewEntry = z.infer<typeof ReviewEntry>;

/** Opening balances from the start date (9.5): each account's balance in its own direction; the rest closes to 33. */
export const OpeningBalances = z.object({
  date: CalendarDay,
  lines: z.array(z.object({ accountId: Id, amount: Money })).min(1, "اكتب رصيد حساب واحد على الأقل").max(300),
});
export type OpeningBalances = z.infer<typeof OpeningBalances>;

/* ---- 9.2 · 9.3 · 9.11 · treasury vouchers and the budget ---- */

/** One form for every voucher kind (demo mvNew); the API checks which sides each kind needs. */
export const NewMove = z.object({
  kind: z.enum(["pay", "receive", "transfer", "advance", "custody", "settle", "reward"]),
  /** reward (client 14/12): what it was for */
  rewardKind: z.enum(["bonus", "target", "gift", "ideal", "other", "ops"], { errorMap: () => ({ message: "اختار نوع المكافأة" }) }).optional(),
  /** the operations bonus: the quarter it settles (default: the voucher's own quarter) */
  rewardPeriod: z.string().regex(/^\d{4}-Q[1-4]$/).optional(),
  date: CalendarDay.optional(),
  fromId: Id.optional(),
  toId: Id.optional(),
  /** pay: the expense · receive: the revenue (42…) · settle: the custody account */
  accountId: Id.optional(),
  /** settle: the expense the custody was spent on */
  expenseId: Id.optional(),
  amount: Money.optional(),
  spent: Money.optional(),
  returned: Money.optional(),
  /** advance / custody / reward: the employee (user id) */
  partyId: Id.optional(),
  party: z.string().trim().max(120).optional(),
  ref: z.string().trim().max(60).optional(),
  memo: z.string().trim().min(2, "اكتب البيان").max(200),
  /** paying a recurring bill this month (9.16) */
  billId: Id.optional(),
});
export type NewMove = z.infer<typeof NewMove>;

export interface MoveEffect { code: string; name: string; before: string; after: string }
export interface MoveView {
  id: string; no: string; kind: string; label: string; date: string; amount: string; spent: string | null; returned: string | null;
  from: { id: string; code: string; name: string } | null; to: { id: string; code: string; name: string } | null;
  account: { id: string; code: string; name: string } | null;
  party: string; ref: string | null; memo: string; by: string; entry: { id: string; no: string };
}
/** After saving: the voucher, its entry and «الأثر على شجرة الحسابات» (before → after), plus a budget warning if one was crossed. */
export interface MoveSaved { move: MoveView; effect: MoveEffect[]; budget: string | null }
export const MoveFilters = Page.extend({ accountId: Id.optional(), kind: z.string().max(20).optional() });
export type MoveFilters = z.infer<typeof MoveFilters>;
export interface MovesView { items: MoveView[]; total: number; page: number; pageSize: number }

export interface CashAccount { id: string; code: string; name: string; kind: string; balance: string }
export interface Holder { accountId: string; code: string; userId: string | null; name: string; balance: string }
/** «الخزن والحركات» + «العهد والسلف»: the safes and banks, open custody, advances, and what a form needs. */
export interface CashView {
  accounts: CashAccount[];
  custody: Holder[];
  advances: Holder[];
  today: { count: number; paid: string; received: string };
  /** expense leaves (5…) with what's left of their budget, for «نوع المصروف» */
  expenses: { id: string; code: string; name: string; left: string | null }[];
  revenues: { id: string; code: string; name: string }[];
  /** «إذن توريد خزنة» (client 2/12): any account of the chart, picked main (parent) → sub (leaf); not only revenues */
  sources: { id: string; code: string; name: string; parent: { id: string; code: string; name: string } | null }[];
  /** Q3 «رد فلوس للعميل»: client accounts (113…) with a credit balance, what a payment voucher may give back */
  refunds: { id: string; code: string; name: string; credit: string }[];
  people: { userId: string; name: string }[];
}

export const BudgetPatch = z.object({
  budget: Money.optional(),
  period: z.enum(["month", "quarter", "year"]).optional(),
  alert: z.number().int().min(1).max(100).optional(),
  active: z.boolean().optional(),
  ownerId: Id.nullable().optional(),
});
export type BudgetPatch = z.infer<typeof BudgetPatch>;
export interface BudgetRow { accountId: string; code: string; name: string; group: string; budget: string | null; period: string; alert: number; active: boolean; owner: { userId: string; name: string } | null; spent: string; left: string | null; pct: number; level: "ok" | "warn" | "bad" | "" }
export interface BudgetView { rows: BudgetRow[]; totals: { budget: string; spent: string; left: string; alerts: number }; people: { userId: string; name: string }[] }
/** «بند جديد بالبادجت بتاعه» (9.9): opens a sub-account under 52 / 53 with its budget. */
export const NewBudgetLine = z.object({
  parent: z.enum(["52", "53"]),
  name: z.string().trim().min(2, "اكتب اسم البند").max(120),
  budget: Money,
  period: z.enum(["month", "quarter", "year"]).default("month"),
  alert: z.number().int().min(1).max(100).default(80),
  ownerId: Id.optional(),
});
export type NewBudgetLine = z.infer<typeof NewBudgetLine>;

/* ---- 9.16 · recurring bills ---- */
export const NewBill = z.object({
  name: z.string().trim().min(2, "اكتب اسم الفاتورة").max(120),
  vendor: z.string().trim().min(1, "اكتب المورد").max(120),
  accountId: Id,
  fromId: Id,
  amount: Money,
  day: z.number().int().min(1).max(28),
});
export type NewBill = z.infer<typeof NewBill>;
export const SkipBill = z.object({ reason: z.string().trim().min(2, "اكتب السبب").max(200) });
export type SkipBill = z.infer<typeof SkipBill>;
export interface BillView {
  id: string; name: string; vendor: string; amount: string; day: number; active: boolean;
  account: { id: string; code: string; name: string }; from: { id: string; code: string; name: string };
  state: "paid" | "skipped" | "off" | "due" | "soon" | "later"; stateLabel: string; move: { id: string; no: string } | null; reason: string | null;
}
export interface BillsView { month: string; label: string; items: BillView[]; due: number }

/* ---- 9.13 · manual journal entries · 9.8 · periods ---- */
export const ManualEntry = z.object({
  date: CalendarDay,
  memo: z.string().trim().min(2, "اكتب البيان").max(200),
  lines: z.array(z.object({ accountId: Id, debit: Money, credit: Money })).min(2, "القيد محتاج سطرين على الأقل").max(40),
});
export type ManualEntry = z.infer<typeof ManualEntry>;
/** After saving a manual entry: the entry and «الأثر على شجرة الحسابات». */
export interface EntrySaved { entry: EntryView; effect: MoveEffect[] }

export interface PeriodView { month: string; label: string; status: "open" | "month" | "quarter"; statusLabel: string }
export const ClosePeriod = z.object({ kind: z.enum(["month", "quarter"]) });
export type ClosePeriod = z.infer<typeof ClosePeriod>;

/** «إقفال السنة» (client 29/11): each past year's result, what its closing entry moved to 33, and whether it changed since. */
export interface YearCloseView { year: string; net: string; closed: string | null; status: "open" | "closed" | "stale"; entryId: string | null }
export const CloseYear = z.object({ year: z.string().regex(/^\d{4}$/, "اختار السنة") });
export type CloseYear = z.infer<typeof CloseYear>;

/**
 * «خزنة الدولار» (client 29/11 · 2/12): amounts in USD, the day's rate, and the account on the other side of its pounds
 * entry on 11106 (the main safe when buying dollars, a revenue / client account when collecting, an expense when paying).
 */
export const NewUsdMove = z.object({
  date: CalendarDay, direction: z.enum(["in", "out"]), amount: Money, note: z.string().trim().min(2, "اكتب البيان").max(200),
  rate: z.string().regex(/^\d{1,6}(\.\d{1,4})?$/, "سعر الصرف رقم، ولحد 4 أرقام بعد العلامة").refine((r) => Number(r) > 0, "اكتب سعر الدولار النهارده"),
  counterId: z.string().min(1, "اختار الحساب التاني"),
});
export type NewUsdMove = z.infer<typeof NewUsdMove>;
/** `rate` / `egp` / `counter` / `entry`: null on the moves recorded before the dollar safe joined the chart (client 2/12). */
export interface UsdMoveView { id: string; date: string; direction: "in" | "out"; amount: string; note: string; by: string; rate: string | null; egp: string | null; counter: string | null; entry: string | null }
export interface UsdBoxView { balance: string; moves: UsdMoveView[] }

/* ---- 9.7 · the income statement ---- */
export const IncomeQuery = z.object({ range: z.enum(["month", "year"]).default("month"), ...PeriodQuery.shape });
export type IncomeQuery = z.infer<typeof IncomeQuery>;
export interface StatementLineView { id: string; code: string; name: string; value: string }
export interface IncomeView {
  range: "month" | "year"; label: string; from: string;
  /** the period's last day (a quarter), or null = up to today */
  to: string | null;
  revenue: string; direct: string; gross: string; selling: string; contribution: string; admin: string; other: string; net: string;
  lines: { revenue: StatementLineView[]; direct: StatementLineView[]; selling: StatementLineView[]; admin: StatementLineView[]; other: { head: StatementLineView; lines: StatementLineView[] }[] };
}

/* ---- 9.14 · payroll ---- */
/** Client 2/12: a figure the accountant changed before paying — HR's value, who changed it, why. */
export interface PayrollEditView { original: string; by: string; at: string; reason: string }
export interface PayrollRowView {
  userId: string; name: string; line: "admin" | "sales"; salary: string;
  /** what comes off before insurance and the advance: deductions + late − kpi − manual */
  attendance: string;
  /** client 2/12: «الخصومات» (absences + penalties) · «التأخيرات» (null = a month approved before the split) · the KPI (+ reward) · «تعديل يدوي» (+ pays more) */
  deductions: string; late: string | null; kpi: string; manual: string;
  advanceLeft: string; advance: string; insurance: string; net: string; advanceAccountId: string | null;
  /** «طريقة الدفع» from the employee's file */
  payMethod: string | null;
  /** the fields the accountant edited (deductions · late · kpi · insurance · manual) */
  edits: Partial<Record<PayrollField, PayrollEditView>>;
}
export interface PayrollView {
  month: string; label: string; payDay: number; due: boolean;
  /** HR approved this month's deductions (7.9); until then the attendance column is 0 */
  deductionsApproved: boolean;
  run: { id: string; at: string; net: string; gross: string; from: string; move: { id: string; no: string } } | null;
  rows: PayrollRowView[]; totals: { salary: string; attendance: string; deductions: string; late: string; kpi: string; manual: string; insurance: string; advance: string; net: string; people: number };
  /** «كاش: 120,000 · InstaPay: 80,000»: the net to prepare per pay method ("" = not set) */
  byMethod: { method: string; net: string }[];
}
export const PayrollFieldParam = z.enum(PAYROLL_FIELDS);
/** The accountant's edit of one figure (client 2/12): «تعديل يدوي» can be − or +, the rest not below zero; a reason always. */
export const PayrollAdjust = z.object({
  value: z.string().trim().regex(/^-?\d+(\.\d{1,2})?$/, "اكتب المبلغ بالأرقام"),
  reason: z.string({ required_error: "اكتب السبب" }).trim().min(2, "اكتب السبب").max(300),
});
export type PayrollAdjust = z.infer<typeof PayrollAdjust>;
export const PayDay = z.object({ day: z.number().int().min(1).max(28) });
export const AdvancePlan = z.object({ amount: Money });
export const PayrollRunInput = z.object({ fromId: Id, date: CalendarDay.optional() });
export type PayrollRunInput = z.infer<typeof PayrollRunInput>;

/** Client 14/12 (Ahmed Ashraf): every reward of a year, by employee and kind — what each one got and its details. */
export const RewardsQuery = z.object({
  year: z.coerce.number().int().min(2020).max(2100).optional(),
  userId: Id.optional(),
  kind: z.enum(["bonus", "target", "gift", "ideal", "other", "ops", "kpi"]).optional(),
});
export type RewardsQuery = z.infer<typeof RewardsQuery>;
export type RewardKindKey = "bonus" | "target" | "gift" | "ideal" | "other" | "ops" | "kpi";

/** Client 14/12: «بونص الأوبريشن» — a quarter's fixed bonuses, what was paid against it, and what's left. */
export const OpsBonusQuery = z.object({ period: z.string().regex(/^\d{4}-Q[1-4]$/).optional() });
export type OpsBonusQuery = z.infer<typeof OpsBonusQuery>;
export interface OpsBonusView {
  period: string;
  periods: Array<{ id: string; label: string }>;
  people: Array<{ userId: string; name: string; department: string; amount: string; paid: string; left: string }>;
  total: string; paid: string; left: string;
}
export interface RewardsView {
  year: number;
  /** one row per employee who got anything (after the filters), the total and each kind */
  people: Array<{ userId: string; name: string; total: string; byKind: Partial<Record<RewardKindKey, string>> }>;
  /** every amount: a «صرف مكافأة» voucher, or a month's KPI reward paid with the salary */
  items: Array<{ id: string; date: string; userId: string; name: string; kind: RewardKindKey; amount: string; memo: string; no: string | null }>;
  total: string;
  employees: Array<{ userId: string; name: string }>;
}
