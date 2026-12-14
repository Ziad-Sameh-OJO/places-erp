/**
 * M-02 · how the money from a deal is shared (client voice notes 3–6, done-deals sheet).
 * - What counts is what was actually collected (owner side + client side), from the first collection on (Q10, Q38).
 * - It is split half to the Buyer side and half to the Seller side; each half equally among that side's salespeople.
 * - A salesperson's share goes into their target; their scheme % of the share is their commission.
 * - The Seller (the unit's agent) only counts once Manar has approved them.
 * - A «note» override (targetBase) changes the target figure only, never the commission.
 * - client 2/12: the salespeople are paid on each collection's NET (what came in − VAT − income tax − invoice purchase −
 *   external commissions); the expected commission is only the salesperson's estimate, never a limit.
 */
import { type Piasters, allocate, formatEGP, percentOf } from "./money.ts";
import type { EntryLine } from "./ledger.ts";

export type DealSide = "buyer" | "seller";
export type DealStatus = "Pending Review" | "Approved" | "Partially Collected" | "Fully Collected" | "Rejected" | "Cancelled";

export interface DealMoney {
  readonly status: DealStatus;
  /** Places' commission due from the owner and from the client */
  readonly commissionOwner: Piasters;
  readonly commissionClient: Piasters;
  readonly payments: ReadonlyArray<DealPayment>;
  readonly buyers: readonly string[];
  readonly sellers: readonly string[];
  readonly sellerApproved: boolean;
  /** client 14/12: «Company» / «Not in inventory sheet» on the Seller side → the Buyer side takes the whole commission */
  readonly sellerSide?: "company" | "outside" | null;
  /** «note»: count a different amount in the targets (null = use what was collected) */
  readonly targetBase: Piasters | null;
  /** recorded only at closing (Q13): counts as a Done Deal but not in anyone's target */
  readonly offTarget: boolean;
}

/** One collection as the rules read it (client 2/12: its NET, and Ahmed's answer to «فاضل فلوس من الصفقة؟»). */
export interface DealPayment {
  readonly side: "owner" | "client";
  readonly amount: Piasters;
  /** what the salespeople are paid on; null / missing = recorded before 2/12, the whole amount */
  readonly net?: Piasters | null;
  /** «فاضل فلوس من الصفقة؟ لأ»: Ahmed closed the deal's collection with this one */
  readonly closes?: boolean;
  /** «أيوه»: the remainder he still expects */
  readonly rest?: Piasters | null;
}

export interface SalesShare {
  readonly salesId: string;
  readonly side: DealSide;
  /** share of the collected money (basis of the commission) */
  readonly share: Piasters;
  /** what goes into the salesperson's target */
  readonly targetShare: Piasters;
  readonly schemePercent: number;
  readonly commission: Piasters;
}

const OFF_BOOKS: ReadonlySet<DealStatus> = new Set(["Pending Review", "Rejected", "Cancelled"]);

export const placesCommission = (d: DealMoney): Piasters => d.commissionOwner + d.commissionClient;
export const collected = (d: DealMoney): Piasters => d.payments.reduce((s, p) => s + p.amount, 0);
export const netOf = (p: DealPayment): Piasters => p.net ?? p.amount;
/** client 2/12: the NET of every collection — what the salespeople's shares and commissions are on. */
export const netCollected = (d: DealMoney): Piasters => d.payments.reduce((s, p) => s + netOf(p), 0);

const sideCollected = (d: DealMoney, side: "owner" | "client"): Piasters => d.payments.filter((p) => p.side === side).reduce((s, p) => s + p.amount, 0);
/** Each side brought at least what the salesperson expected from it (client 2/12: an estimate; more is fine). */
const covered = (d: DealMoney): boolean => sideCollected(d, "owner") >= d.commissionOwner && sideCollected(d, "client") >= d.commissionClient;
/** client 2/12 «Ahmed decides Fully Collected»: every side covered, or he answered «فاضل فلوس من الصفقة؟ لأ». */
export const collectionDone = (d: DealMoney): boolean => d.payments.some((p) => p.closes) || (collected(d) > 0 && covered(d));

/**
 * What's still to come: nothing once the collection is done; else the remainder Ahmed said he expects on the last
 * collection, or — before any (or after one recorded before 2/12) — the salesperson's estimate left (client 2/12).
 */
export function remaining(d: DealMoney): Piasters {
  if (collectionDone(d)) return 0;
  const rest = d.payments.at(-1)?.rest;
  return rest != null ? rest : Math.max(0, placesCommission(d) - collected(d));
}

/** Revenue, targets and Transactions start at the first collection; a cancelled deal drops out everywhere (Q12). */
export const countsAsRevenue = (d: DealMoney): boolean => !OFF_BOOKS.has(d.status) && collected(d) > 0;
export const countsInTarget = (d: DealMoney): boolean => countsAsRevenue(d) && !d.offTarget;

export function collectionStatus(d: DealMoney): DealStatus {
  if (OFF_BOOKS.has(d.status)) return d.status;
  return collectionDone(d) ? "Fully Collected" : collected(d) > 0 ? "Partially Collected" : "Approved";
}

/**
 * 5.3 · client 2/12: why a collection can't be recorded, or null — only on an approved deal not fully collected, and
 * above zero. No upper limit: it can be less or more than the salesperson expected.
 */
export function collectionProblem(d: DealMoney, amount: Piasters): string | null {
  if (d.status !== "Approved" && d.status !== "Partially Collected") return "التحصيل بيتسجّل على صفقة اتوافق عليها ولسه متحصّلتش بالكامل";
  if (!(amount > 0)) return "المبلغ لازم يبقى أكبر من صفر";
  return null;
}

/**
 * client 2/12 «فاضل فلوس من الصفقة؟»: asked when, after this collection (`after`), a side still brought less than the
 * salesperson expected. «لأ» (more false) closes the collection; «أيوه» needs the remainder expected and the day it's due
 * (not before the collection's day). Returns what's missing, or null (also when it isn't asked: the answer is ignored).
 */
export interface RestAnswer { readonly more: boolean; readonly rest?: Piasters | undefined; readonly dueOn?: string | undefined }
export const asksRest = (after: DealMoney): boolean => !covered(after);
export function restProblem(after: DealMoney, answer: RestAnswer | undefined, date: string): string | null {
  if (!asksRest(after)) return null;
  if (!answer) return "جاوب: فاضل فلوس من الصفقة؟";
  if (!answer.more) return null;
  if (!(answer.rest && answer.rest > 0)) return "اكتب الباقي المتوقع كام";
  if (!answer.dueOn) return "اختار تاريخ تحصيل الباقي";
  return answer.dueOn < date ? "تاريخ تحصيل الباقي مينفعش يبقى قبل تاريخ التحصيل" : null;
}

/**
 * 5.15 · M-07 «تعديل يدوي لحد عنده صلاحية» (demo deals.js payEdit): why a recorded collection (and its TCRs) can't take
 * `amount` instead of `old`, or null. A reason is required; no upper limit (client 2/12); a fully collected deal can't
 * drop back (`after` = the deal with the new amount): its salespeople's commission is already due.
 */
export function collectionEditProblem(d: DealMoney, after: DealMoney, old: Piasters, amount: Piasters, reason: string): string | null {
  if (d.status !== "Partially Collected" && d.status !== "Fully Collected") return "التعديل بيبقى على تحصيل صفقة شغالة";
  if (!reason.trim()) return "اكتب السبب";
  if (!(amount > 0)) return "المبلغ لازم يبقى أكبر من صفر";
  if (amount === old) return "ده نفس المبلغ";
  if (d.status === "Fully Collected" && !collectionDone(after)) return "الصفقة اتحصّلت بالكامل وعمولات السيلز اتثبتت عليها · مينفعش تقلّ";
  return null;
}

/**
 * M-02 «محسوم في ميتنج 4 نوفمبر»: once the Office Manager approves, the accountant gets «حصّل عمولة» (demo finance.js
 * financeInbox) and keeps it until the collection is done (client 2/12: he decides it).
 */
export const awaitsCollection = (d: DealMoney): boolean =>
  (d.status === "Approved" || d.status === "Partially Collected") && !collectionDone(d) && placesCommission(d) > 0;

export const buyersOf = (d: DealMoney): readonly string[] => d.buyers;
export const sellersOf = (d: DealMoney): readonly string[] => (d.sellerApproved ? d.sellers : []);

/**
 * Example from the client: 100,000 collected, two buyers and one seller →
 * each buyer 25,000, the seller 50,000; at a 30% scheme the seller earns 15,000.
 */
export function splitDeal(d: DealMoney, schemeOf: (salesId: string) => number): SalesShare[] {
  const base = netCollected(d); // client 2/12: on the NET
  const targetBase = d.targetBase ?? base;
  // half to each side (client 27/10); a Seller side that is «Company» or «Not in inventory sheet» leaves it all to the Buyers (client 14/12)
  const whole = !!d.sellerSide;
  const [buyerHalf, sellerHalf] = whole ? [base, 0] : allocate(base, 2) as [Piasters, Piasters];
  const [buyerTarget, sellerTarget] = whole ? [targetBase, 0] : allocate(targetBase, 2) as [Piasters, Piasters];
  const out: SalesShare[] = [];
  const sides: Array<[DealSide, readonly string[], Piasters, Piasters]> = [
    ["buyer", buyersOf(d), buyerHalf, buyerTarget],
    ["seller", whole ? [] : sellersOf(d), sellerHalf, sellerTarget],
  ];
  for (const [side, ids, half, targetHalf] of sides) {
    if (ids.length === 0) continue;
    const shares = allocate(half, ids.length);
    const targets = allocate(targetHalf, ids.length);
    ids.forEach((salesId, i) => {
      const scheme = schemeOf(salesId);
      out.push({ salesId, side, share: shares[i]!, targetShare: targets[i]!, schemePercent: scheme, commission: percentOf(shares[i]!, scheme) });
    });
  }
  return out;
}

/** One Transaction for every salesperson named on a deal that counts (two buyers = one each). */
export function transactionsOf(salesId: string, deals: readonly DealMoney[]): number {
  return deals.filter((d) => countsAsRevenue(d) && (buyersOf(d).includes(salesId) || sellersOf(d).includes(salesId))).length;
}

export function targetAchieved(salesId: string, deals: readonly DealMoney[], schemeOf: (id: string) => number): Piasters {
  return deals.filter(countsInTarget).reduce((sum, d) => sum + splitDeal(d, schemeOf).filter((s) => s.salesId === salesId).reduce((a, s) => a + s.targetShare, 0), 0);
}

/** 9.15 (4 Nov): a salesperson's commission on one deal is payable once it's fully collected, minus what was paid on it. */
export function payoutDue(d: DealMoney, salesId: string, schemeOf: (id: string) => number, paid: Piasters): Piasters {
  if (d.status !== "Fully Collected") return 0;
  const earned = splitDeal(d, schemeOf).filter((s) => s.salesId === salesId).reduce((a, s) => a + s.commission, 0);
  return Math.max(0, earned - paid);
}

/** The deal's line in «كشف عمولة» (demo finance.js): due · paid · waiting for the rest · not collected yet. */
export function payoutState(d: DealMoney, due: Piasters): string {
  if (d.status === "Fully Collected") return due > 0 ? "مستحقة · اتحصّلت بالكامل" : "اتصرفت";
  return collected(d) > 0 ? `مستنية باقي التحصيل ${formatEGP(remaining(d))}` : "لسه مااتحصّلتش";
}

/** «الـ TCRs» report (client 2/12): what was paid against a TCR's commission — all of it, none yet, or part. */
export type TcrPaid = "paid" | "none" | "partial";
export function tcrPaid(commission: Piasters, paid: Piasters): TcrPaid {
  if (paid <= 0) return "none";
  return paid >= commission ? "paid" : "partial";
}

/**
 * Why a «صرف عمولة سيلز» can't go out, or null: never above what's due on the deal (or the TL's own figure), and never
 * above their 21103 balance — a cancelled deal already paid out leaves it lower, so the next payout takes it back (Q12).
 */
export function payoutProblem(due: Piasters, balance: Piasters, amount: Piasters): string | null {
  if (!(amount > 0)) return "المبلغ لازم يبقى أكبر من صفر";
  if (due <= 0) return "مفيش عمولة مستحقة هنا";
  if (amount > due) return `المستحق ${formatEGP(due)} بس`;
  if (amount > balance) return `رصيد حسابه في العمولات المستحقة ${formatEGP(Math.max(0, balance))} بس`;
  return null;
}

/**
 * 9.6 (4 Nov tree: 5303 «عمولة اوبريشن» · 5304 «عمولات خارجية»): booked with the revenue at the first collection.
 * Operations = opsPct% of Places' commission; external = the amount the Office Manager wrote on the review, else
 * externalPct%. The rates are the Super Admin's settings, the demo's 5% and 0 until the client confirms (needs-client).
 */
export interface DirectCostRates { readonly opsPct: number; readonly externalPct: number }
export function directCosts(commission: Piasters, rates: DirectCostRates, external: Piasters | null): { ops: Piasters; external: Piasters } {
  return { ops: percentOf(commission, rates.opsPct), external: external ?? percentOf(commission, rates.externalPct) };
}

/** Dr each expense / Cr what's owed on it; null when both are zero. */
export function directCostLines(c: { ops: Piasters; external: Piasters }, a: { opsExpense: string; opsDue: string; extExpense: string; extDue: string }): EntryLine[] | null {
  const lines: EntryLine[] = [];
  if (c.ops > 0) lines.push({ accountId: a.opsExpense, debit: c.ops, credit: 0 }, { accountId: a.opsDue, debit: 0, credit: c.ops });
  if (c.external > 0) lines.push({ accountId: a.extExpense, debit: c.external, credit: 0 }, { accountId: a.extDue, debit: 0, credit: c.external });
  return lines.length ? lines : null;
}

/**
 * Q40 (9.10): in the Cost Center a campaign's spend is spread over the Qualified leads it brought; a deal carries one
 * lead's share. With no Qualified lead yet the deal carries all of it (the demo's «|| 1»). The books keep the total.
 */
export const campaignShare = (spent: Piasters, qualified: number): Piasters => (qualified > 0 ? Math.round(spent / qualified) : spent);

/* ---- client 2/12: what's taken off a collection, and where each part goes ---- */

/** «نسبة التيم ليدر»: the %s the tiers use (client 14/12: worked out from the team's tier, not picked any more). */
export const TL_PCTS = [4, 6, 8, 10] as const;
/** «فلوس لله»: the client's examples until finance edits the list (setting charityPcts). */
export const DEFAULT_CHARITY_PCTS = [3, 3.5];
/** «نسبة نانسي»: the Office Manager's fixed % on every deal (setting officeManagerPct). */
export const DEFAULT_OFFICE_MANAGER_PCT = 0.5;

/** What Ahmed types on a collection: the amounts, and the % picked for charity and the TL (0 = none). */
export interface Deductions {
  readonly vat: Piasters;
  readonly incomeTax: Piasters;
  readonly invoicePurchase: Piasters;
  readonly external: Piasters;
  readonly charityPct: number;
  readonly tlPct: number;
}
export const NO_DEDUCTIONS: Deductions = { vat: 0, incomeTax: 0, invoicePurchase: 0, external: 0, charityPct: 0, tlPct: 0 };

export interface CollectionSplit extends Deductions {
  readonly gross: Piasters;
  /** VAT + income tax → «مكاسب ضرائب» */
  readonly taxes: Piasters;
  /** gross − taxes − invoice purchase − external: what the salespeople are paid on */
  readonly net: Piasters;
  readonly officeManagerPct: number;
  /** on the NET, not taken off it */
  readonly officeManager: Piasters;
  readonly tl: Piasters;
  readonly charity: Piasters;
}

/**
 * The client's own example: 1,000,000 collected, VAT 100,000, income tax 50,000, external 50,000 → NET 800,000;
 * Nancy 0.5% = 4,000, the TL 6% = 48,000, charity 3% = 24,000 — all on the NET, none of them taken off it.
 */
export function collectionSplit(gross: Piasters, d: Deductions, officeManagerPct: number): CollectionSplit {
  const taxes = d.vat + d.incomeTax;
  const net = gross - taxes - d.invoicePurchase - d.external;
  return { ...d, gross, taxes, net, officeManagerPct, officeManager: percentOf(net, officeManagerPct), tl: percentOf(net, d.tlPct), charity: percentOf(net, d.charityPct) };
}

/** Why these deductions can't go on this collection, or null: whole piasters, not below zero, a % from its list, the NET not below zero. */
export function deductionsProblem(gross: Piasters, d: Deductions, charityPcts: readonly number[]): string | null {
  const amounts = [d.vat, d.incomeTax, d.invoicePurchase, d.external];
  if (amounts.some((a) => !Number.isInteger(a) || a < 0)) return "المبالغ مابتبقاش بالسالب";
  if (d.charityPct && !charityPcts.includes(d.charityPct)) return "اختار نسبة «فلوس لله» من القايمة";
  return gross - amounts.reduce((s, a) => s + a, 0) < 0 ? "الخصومات أكبر من المبلغ المتحصّل" : null;
}

/** `total` over the weights in proportion, whole piasters adding back to `total` (largest remainder). */
export function allocateBy(total: Piasters, weights: readonly number[]): Piasters[] {
  const sum = weights.reduce((s, w) => s + w, 0);
  if (!sum) return weights.map(() => 0);
  const exact = weights.map((w) => (total * w) / sum);
  const out = exact.map(Math.floor);
  const order = exact.map((x, i) => [x - Math.floor(x), i] as const).sort((a, b) => b[0] - a[0]);
  for (let k = 0, left = total - out.reduce((s, x) => s + x, 0); left > 0; k++, left--) out[order[k % order.length]![1]]! += 1;
  return out;
}

/**
 * The TL's % of the NET goes to the Team Leaders of the people sharing it, in proportion to their shares (a deal whose
 * Buyer and Seller sit in two teams pays both TLs; one team → its TL gets it all). Someone with no TL adds nothing.
 */
export function tlParts(tl: Piasters, shares: ReadonlyArray<{ salesId: string; share: Piasters }>, tlOf: (salesId: string) => string | null): Map<string, Piasters> {
  const withTl = shares.filter((s) => tlOf(s.salesId));
  const parts = allocateBy(tl, withTl.map((s) => s.share));
  const out = new Map<string, Piasters>();
  withTl.forEach((s, i) => { const id = tlOf(s.salesId)!; out.set(id, (out.get(id) ?? 0) + parts[i]!); });
  return out;
}

/**
 * Client 14/12 (Ahmed Ashraf): the TL's % isn't picked any more — each Team Leader gets their own tier's % (the team's
 * achievement of its yearly target so far, this collection included) on their people's part of the collection's NET.
 * The NET is spread over the shares of the people who have a TL (as tlParts did); `base` is what each TL's % is taken on.
 */
export interface TlCut { readonly tlId: string; readonly base: Piasters; readonly pct: number; readonly amount: Piasters }
export function tlCuts(net: Piasters, shares: ReadonlyArray<{ salesId: string; share: Piasters }>, tlOf: (salesId: string) => string | null, pctOf: (tlId: string) => number): TlCut[] {
  const withTl = shares.filter((s) => tlOf(s.salesId) && s.share > 0);
  if (net <= 0 || !withTl.length) return [];
  const parts = allocateBy(net, withTl.map((s) => s.share));
  const base = new Map<string, Piasters>();
  withTl.forEach((s, i) => { const id = tlOf(s.salesId)!; base.set(id, (base.get(id) ?? 0) + parts[i]!); });
  return [...base].map(([tlId, b]) => { const pct = pctOf(tlId); return { tlId, base: b, pct, amount: percentOf(b, pct) }; });
}
/** The % a collection shows when its TLs got different ones: the TL money over the NET (one TL → their own %). */
export const effectiveTlPct = (net: Piasters, cuts: readonly TlCut[]): number =>
  cuts.length === 1 ? cuts[0]!.pct : net > 0 ? Math.round((cuts.reduce((s, c) => s + c.amount, 0) / net) * 10_000) / 100 : 0;

/**
 * Client 14/12: on 31/12 the TL's year is settled — the tier the team reached for the whole year, on everything their
 * % was taken on during the year, less what they already got collection by collection (at the lower tiers on the way).
 */
export function tlYearEnd(cuts: ReadonlyArray<{ base: Piasters; amount: Piasters }>, finalPct: number): { base: Piasters; paid: Piasters; owed: Piasters; due: Piasters } {
  const base = cuts.reduce((s, c) => s + c.base, 0), paid = cuts.reduce((s, c) => s + c.amount, 0), owed = percentOf(base, finalPct);
  return { base, paid, owed, due: Math.max(0, owed - paid) };
}

export interface CollectionAccounts {
  readonly client: string; readonly revenue: string; readonly taxGains: string;
  readonly invoiceExpense: string; readonly invoiceDue: string;
  readonly externalExpense: string; readonly externalDue: string;
  readonly opsExpense: string; readonly opsDue: string;
  readonly officeManagerExpense: string; readonly officeManagerDue: string | null;
  readonly tlExpense: string; readonly tls: ReadonlyArray<{ accountId: string; amount: Piasters }>;
  readonly charity: string; readonly cash: string;
}

/**
 * client 2/12: one balanced entry per collection, next to its receipt voucher (Dr the safe / Cr the client's account):
 * Dr the client / Cr the revenue line (gross − taxes) and «مكاسب ضرائب» (the taxes); each deduction Dr its expense / Cr
 * what's owed on it; charity moves from the safe the money came into to «حساب لله». `booked` = Places' whole commission
 * was already booked as revenue at the deal's first collection (the rule before 2/12): only the taxes move from that
 * revenue to «مكاسب ضرائب». Zero parts are left out; null when nothing is left.
 */
export function collectionLines(s: CollectionSplit & { ops: Piasters }, a: CollectionAccounts, booked: boolean): EntryLine[] | null {
  const lines: EntryLine[] = [];
  const pair = (dr: string, cr: string, amount: Piasters) => {
    if (amount > 0 && dr !== cr) lines.push({ accountId: dr, debit: amount, credit: 0 }, { accountId: cr, debit: 0, credit: amount });
  };
  if (booked) pair(a.revenue, a.taxGains, s.taxes);
  else {
    lines.push({ accountId: a.client, debit: s.gross, credit: 0 });
    if (s.gross - s.taxes > 0) lines.push({ accountId: a.revenue, debit: 0, credit: s.gross - s.taxes });
    if (s.taxes > 0) lines.push({ accountId: a.taxGains, debit: 0, credit: s.taxes });
  }
  pair(a.invoiceExpense, a.invoiceDue, s.invoicePurchase);
  pair(a.externalExpense, a.externalDue, s.external);
  pair(a.opsExpense, a.opsDue, s.ops);
  if (a.officeManagerDue) pair(a.officeManagerExpense, a.officeManagerDue, s.officeManager);
  const tls = a.tls.filter((t) => t.amount > 0);
  if (tls.length) {
    lines.push({ accountId: a.tlExpense, debit: tls.reduce((x, t) => x + t.amount, 0), credit: 0 });
    for (const t of tls) lines.push({ accountId: t.accountId, debit: 0, credit: t.amount });
  }
  pair(a.charity, a.cash, s.charity);
  return lines.length ? lines : null;
}
