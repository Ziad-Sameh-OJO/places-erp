/**
 * M-07 · the general ledger: the chart of accounts and double-entry journal entries.
 * Accountant's meeting (4 Nov): every movement posts one balanced entry; the five roots are fixed; a parent's balance
 * is the sum of its children; a new sub-account's code comes from its parent's code.
 */
import type { Piasters } from "./money.ts";

export type Nature = "dr" | "cr";

/** The five roots of the chart (M-07, 4 Nov): fixed, never added or removed. */
export const ROOT_ACCOUNTS = [
  { code: "1", name: "الأصول", nature: "dr" },
  { code: "2", name: "الخصوم", nature: "cr" },
  { code: "3", name: "حقوق الملكية", nature: "cr" },
  { code: "4", name: "الإيرادات", nature: "cr" },
  { code: "5", name: "المصروفات", nature: "dr" },
] as const satisfies readonly { code: string; name: string; nature: Nature }[];

/** Retained earnings and the year's result in the accountant's chart (33, 34): the system keeps them, nobody posts under them. */
export const RETAINED_EARNINGS = "33";
export const YEAR_RESULT = "34";

/** An account's nature follows its root: assets and expenses are debit, the rest credit. */
export function natureOf(code: string): Nature {
  const root = ROOT_ACCOUNTS.find((r) => r.code === code[0]);
  if (!root) throw new RangeError(`no root for account code ${code}`);
  return root.nature;
}

/** A balance in the account's own direction: debit-natured = debit − credit, credit-natured = credit − debit. */
export const balanceOf = (nature: Nature, debit: Piasters, credit: Piasters): Piasters => (nature === "dr" ? debit - credit : credit - debit);

/**
 * The code of a new sub-account (M-07, 4 Nov: «الكود بيتعمل لوحده من كود الأب»): the parent's code plus the next
 * two-digit number after its children's (2203 after 2201 and 2202), as the accountant's own sheet numbers sub-lines.
 * Clients under 113 take three digits (113001…, 9.12).
 */
export function nextChildCode(parentCode: string, childCodes: readonly string[], digits = 2): string {
  const used = childCodes.filter((c) => c.startsWith(parentCode) && c.length === parentCode.length + digits).map((c) => Number(c.slice(parentCode.length)));
  const next = used.length ? Math.max(...used) + 1 : 1;
  if (next >= 10 ** digits) throw new RangeError(`account ${parentCode} has no free ${digits}-digit sub-account code`);
  return parentCode + String(next).padStart(digits, "0");
}

export interface EntryLine {
  readonly accountId: string;
  readonly debit: Piasters;
  readonly credit: Piasters;
}

/**
 * Why an entry can't be posted, or null when it can (M-07 · 9.5 / 9.13): at least two lines, each line either a debit
 * or a credit (whole piasters, not both, not zero), and total debit = total credit.
 */
export function entryProblem(lines: readonly EntryLine[]): string | null {
  if (lines.length < 2) return "القيد محتاج سطرين على الأقل";
  for (const l of lines) {
    if (!Number.isInteger(l.debit) || !Number.isInteger(l.credit) || l.debit < 0 || l.credit < 0) return "المبالغ لازم تبقى موجبة";
    if ((l.debit > 0) === (l.credit > 0)) return "كل سطر يا مدين يا دائن (مش الاتنين ولا صفر)";
  }
  const { debit, credit } = entryTotals(lines);
  return debit === credit ? null : "القيد مش متوازن: المدين لازم يساوي الدائن";
}

/** 9.6 · Q12: the entry that undoes another one (a cancelled deal's revenue and commissions): every line's sides swapped. */
export const reversalLines = (lines: readonly EntryLine[]): EntryLine[] => lines.map((l) => ({ accountId: l.accountId, debit: l.credit, credit: l.debit }));

export function entryTotals(lines: readonly EntryLine[]): { debit: Piasters; credit: Piasters } {
  return lines.reduce((t, l) => ({ debit: t.debit + l.debit, credit: t.credit + l.credit }), { debit: 0, credit: 0 });
}

/**
 * Live balances for the whole tree: each account's own movements in its direction, and every parent = the sum of its
 * children (M-07, 4 Nov). `own` holds each account's total debit and credit.
 */
export function rollUp(
  accounts: readonly { id: string; parentId: string | null; nature: Nature }[],
  own: ReadonlyMap<string, { debit: Piasters; credit: Piasters }>,
): Map<string, Piasters> {
  const kids = new Map<string, string[]>();
  for (const a of accounts) if (a.parentId) kids.set(a.parentId, [...(kids.get(a.parentId) ?? []), a.id]);
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const out = new Map<string, Piasters>();
  const visit = (id: string): Piasters => {
    const a = byId.get(id)!;
    const children = kids.get(id) ?? [];
    const m = own.get(id) ?? { debit: 0, credit: 0 };
    // a parent can still carry movements of its own (an account that later got sub-accounts): they count too
    const total = balanceOf(a.nature, m.debit, m.credit) + children.reduce((s, c) => s + signedFor(a.nature, byId.get(c)!.nature, visit(c)), 0);
    out.set(id, total);
    return total;
  };
  for (const a of accounts) if (!a.parentId) visit(a.id);
  return out;
}

/** A child of the other nature under a parent (a contra account) counts against it. */
const signedFor = (parent: Nature, child: Nature, amount: Piasters): Piasters => (parent === child ? amount : -amount);

export interface BreakdownLine { id: string; code: string; name: string; balance: Piasters }
export interface BreakdownGroup extends BreakdownLine { items: BreakdownLine[] }
/**
 * «التحليلي» of one account (client 2/12 «المصروفات المستحقة» = 211): its children as groups, each with its own
 * sub-accounts (a salesperson under 21103). Balances come rolled up (`rollUp`); accounts with nothing on them drop out.
 */
export function breakdown(
  accounts: readonly { id: string; parentId: string | null; code: string; name: string }[],
  balance: ReadonlyMap<string, Piasters>,
  rootCode: string,
): { balance: Piasters; groups: BreakdownGroup[] } {
  const root = accounts.find((a) => a.code === rootCode);
  if (!root) return { balance: 0, groups: [] };
  const line = (a: { id: string; code: string; name: string }): BreakdownLine => ({ id: a.id, code: a.code, name: a.name, balance: balance.get(a.id) ?? 0 });
  const under = (id: string) => accounts.filter((a) => a.parentId === id).sort((x, y) => x.code.localeCompare(y.code)).map(line);
  const groups = under(root.id).map((g) => ({ ...g, items: under(g.id).filter((l) => l.balance !== 0) })).filter((g) => g.balance !== 0 || g.items.length);
  return { balance: balance.get(root.id) ?? 0, groups };
}

/**
 * The opening balances (9.5): one entry from a start date, each account in its own direction, and the difference
 * closes against retained earnings so the entry balances.
 */
export function openingLines(
  rows: readonly { accountId: string; nature: Nature; amount: Piasters }[],
  retainedEarningsId: string,
): EntryLine[] {
  const lines: EntryLine[] = rows.filter((r) => r.amount !== 0).map((r) => {
    const debitSide = (r.nature === "dr") === (r.amount > 0);
    const a = Math.abs(r.amount);
    return { accountId: r.accountId, debit: debitSide ? a : 0, credit: debitSide ? 0 : a };
  });
  const { debit, credit } = entryTotals(lines);
  if (debit !== credit) lines.push({ accountId: retainedEarningsId, debit: debit < credit ? credit - debit : 0, credit: debit > credit ? debit - credit : 0 });
  return lines;
}

/* ---- periods (M-07 9.8; the accountant's meeting, 4 Nov) ---- */
const AR_MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
/** «2026-11» for a Cairo day «2026-11-04». */
export const monthOf = (day: string): string => day.slice(0, 7);
export const monthLabel = (month: string): string => `${AR_MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
export type PeriodStatus = "open" | "month" | "quarter";
export const PERIOD_STATUS_LABEL: Record<PeriodStatus, string> = { open: "مفتوح", month: "مقفول شهرياً", quarter: "مقفول ربع سنوي" };

/**
 * A month's status: only a month the accountant closed by hand (the month or its quarter) is closed. Client 29/11
 * («منقفلش التعديلات على السنة القديمة»): past months no longer close by themselves. `closed` = the months closed by hand.
 */
export function periodStatus(month: string, closed: ReadonlyMap<string, PeriodStatus>): PeriodStatus {
  return closed.get(month) ?? "open";
}

/** Why nothing can post on this day, or null. Opening balances sit on the start date and are exempt. */
export function closedProblem(day: string, closed: ReadonlyMap<string, PeriodStatus>): string | null {
  return periodStatus(monthOf(day), closed) === "open" ? null : `شهر ${monthLabel(monthOf(day))} مقفول · مينفعش تسجّل حركة فيه`;
}

/* ---- «إقفال السنة» (client 29/11: the accountant closes the year; the old year stays editable) ---- */
export const YEAR_CLOSE = "year-close";
export type YearStatus = "open" | "closed" | "stale";

/** A year's result from its lines: revenue (4) − expenses (5) = Σ credit − debit over both roots. */
export const yearNet = (lines: readonly { code: string; debit: Piasters; credit: Piasters }[]): Piasters =>
  lines.reduce((s, l) => s + (/^[45]/.test(l.code) ? l.credit - l.debit : 0), 0);

/**
 * The closing entry: the year's profit moves from 34 to retained earnings (Dr 34 · Cr 33), a loss the other way. 34's
 * live figure is revenue − expenses of all time plus its own lines, so after this entry it shows only the years not
 * closed yet: a closed year is never counted twice, and the balance sheet keeps balancing.
 */
export function yearCloseLines(net: Piasters, retainedEarningsId: string, yearResultId: string): EntryLine[] {
  const a = Math.abs(net);
  return net > 0
    ? [{ accountId: yearResultId, debit: a, credit: 0 }, { accountId: retainedEarningsId, debit: 0, credit: a }]
    : [{ accountId: retainedEarningsId, debit: a, credit: 0 }, { accountId: yearResultId, debit: 0, credit: a }];
}

/** Not closed, closed, or changed after its close (an edit to the old year: «السنة اتعدّلت بعد الإقفال · اقفلها تاني»). */
export const yearStatus = (net: Piasters, closedNet: Piasters | null): YearStatus => (closedNet === null ? "open" : closedNet === net ? "closed" : "stale");

/* ---- «خزنة الدولار» (client 29/11 · 2/12): the company's dollars, account 11106 under «الخزينة» ---- */
/** client 2/12: the dollar safe is a chart account; its pounds side is in the ledger, its dollars on its movements. */
export const USD_SAFE_ACCOUNT = "11106";
export interface UsdMove { readonly direction: "in" | "out"; readonly amount: Piasters }
/** The dollar safe's balance in cents: Σ in − Σ out. */
export const usdBalance = (moves: readonly UsdMove[]): Piasters => moves.reduce((s, m) => s + (m.direction === "in" ? m.amount : -m.amount), 0);
/** Why a movement can't be recorded, or null: a positive amount, and no more out than the box holds. */
export function usdMoveProblem(balance: Piasters, move: UsdMove): string | null {
  if (!Number.isInteger(move.amount) || move.amount <= 0) return "المبلغ لازم يبقى أكبر من صفر";
  return move.direction === "out" && move.amount > balance ? "رصيد خزنة الدولار مش مكفّي" : null;
}

/**
 * client 2/12: what a dollar movement posts in pounds = dollars × that day's rate, to the piaster (half up). `rate` is
 * the decimal string (up to 4 places), multiplied as integers so 1,000.00 × 48.3512 can't drift.
 */
export function usdInPounds(usd: Piasters, rate: string): Piasters {
  const [whole = "0", frac = ""] = rate.split(".");
  const r10k = BigInt(whole + frac.padEnd(4, "0").slice(0, 4));
  return Number((BigInt(usd) * r10k + 5000n) / 10000n);
}

/** client 2/12: «وارد» Dr the dollar safe / Cr the other account; «صادر» the other way round. */
export function usdMoveLines(direction: UsdMove["direction"], safeId: string, counterId: string, egp: Piasters): EntryLine[] {
  const [dr, cr] = direction === "in" ? [safeId, counterId] : [counterId, safeId];
  return [{ accountId: dr, debit: egp, credit: 0 }, { accountId: cr, debit: 0, credit: egp }];
}

/* ---- the income statement (M-07 9.7): the stages Dr. Ali reads, from the chart ---- */
/** Direct costs = the commissions (demo «@» lines under 53): taken off revenue first, for «ربح الصفقات». */
export const DIRECT_COSTS = ["5302", "5303", "5304", "5305", "5318"] as const; // 5318 «عمولة Office Manager» (client 2/12)
export interface StatementLine { code: string; name: string; value: Piasters }
export interface IncomeStatement {
  revenue: Piasters; direct: Piasters; gross: Piasters; selling: Piasters; contribution: Piasters; admin: Piasters; other: Piasters; net: Piasters;
  lines: { revenue: StatementLine[]; direct: StatementLine[]; selling: StatementLine[]; admin: StatementLine[]; other: { head: StatementLine; lines: StatementLine[] }[] };
}

/**
 * Revenue (4) − direct (commissions) = «ربح الصفقات» − selling (53 without commissions) = «ربح النشاط» − admin (52)
 * − other expenses (54–58) = net profit. `leaves` = each leaf's movement in the period in its own direction; `heads` =
 * the 54–58 accounts by name. Net always equals 4 − 5, i.e. account 34 (the accountant's chart, 4 Nov).
 */
export function incomeStatement(leaves: readonly StatementLine[], heads: readonly { code: string; name: string }[]): IncomeStatement {
  const direct = new Set<string>(DIRECT_COSTS);
  const under = (p: string) => leaves.filter((l) => l.code.startsWith(p));
  const sum = (ls: readonly StatementLine[]) => ls.reduce((s, l) => s + l.value, 0);
  const revenue = under("4"), dir = leaves.filter((l) => direct.has(l.code)), selling = under("53").filter((l) => !direct.has(l.code)), admin = under("52");
  const other = heads.filter((h) => /^5[4-9]/.test(h.code)).map((h) => ({ head: { ...h, value: sum(under(h.code)) }, lines: under(h.code).filter((l) => l.code !== h.code) }));
  const r = sum(revenue), d = sum(dir), s = sum(selling), a = sum(admin), o = other.reduce((t, x) => t + x.head.value, 0);
  return { revenue: r, direct: d, gross: r - d, selling: s, contribution: r - d - s, admin: a, other: o, net: r - d - s - a - o, lines: { revenue, direct: dir, selling, admin, other } };
}

/* ---- «القيود الأوتوماتيك» (client 2/12, Ahmed Ashraf: «أي قيد بيتعمل أوتوماتيك تجيبلي نوتيفيكيشن … ما يتعملش لوحده وأتفاجئ بيه») ---- */
/** What a person typed and saved themselves: a manual entry or a voucher. Every other source is the system's own entry. */
export const TYPED_SOURCES = ["manual", "voucher"];
export const isAutoEntry = (source: string): boolean => !TYPED_SOURCES.includes(source);

/** Why the system posted it, by its source (and, for a deal, the step of the deal it came from). */
const DEAL_STEP: Record<string, string> = {
  "إثبات إيراد عمولة": "أول تحصيل على الصفقة",
  "تكاليف الصفقة المباشرة": "أول تحصيل على الصفقة",
  "عمولة مبيعات مستحقة": "الصفقة اتحصّلت بالكامل",
};
const SOURCE_REASON: Record<string, string> = {
  // client 2/12 (#671): each collection books its revenue and deductions; the memo «تحصيل D-412 · …» is the reason itself
  "deal-collection": "تحصيل",
  "tl-commission": "تغيّر تحقيق الفريق",
  reversal: "عكس قيد",
  opening: "رصيد افتتاحي",
  [YEAR_CLOSE]: "إقفال السنة",
  usd: "حركة خزنة الدولار",
  "client-merge": "دمج ملفين لنفس العميل",
};

/** The step alone («أول تحصيل على الصفقة»): what the journal shows next to the memo, so a hidden memo (M-09) stays hidden. */
export const autoEntryWhy = (e: { source: string; nature: string }): string => (e.source === "deal" ? DEAL_STEP[e.nature] ?? "صفقة" : SOURCE_REASON[e.source] ?? e.nature);

/**
 * The readable «بناءً على …» of an automatic entry: the step that made it, then its memo, which the system writes with
 * the specifics (deal code and company, the TL and the month, the entry it reverses): «أول تحصيل على الصفقة · عمولة D-413 · مكتب الريادة».
 */
export function autoEntryReason(e: { source: string; nature: string; memo: string }): string {
  const why = autoEntryWhy(e);
  return !e.memo ? why : e.memo.startsWith(why) ? e.memo : `${why} · ${e.memo}`;
}
