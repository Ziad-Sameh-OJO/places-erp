/**
 * M-12 · monthly targets (11.8): a salesperson's achievement in a period is his share of what was collected on his deals
 * in that period (M-02 splitDeal, targetAchieved); a Transaction counts in the month of the deal's first collection.
 * Example from the client: 1.5M achieved of a 3M target → 50%.
 */
import { type DealMoney, type DealPayment, type DealStatus, countsAsRevenue, splitDeal, transactionsOf, targetAchieved } from "./commission.ts";
import { type Piasters, fromDecimal } from "./money.ts";
import type { TlTier } from "./team-leader.ts";
import { type WorkCalendar, PLACES_CALENDAR, dayStart } from "./business-time.ts";

export interface DealRow extends Omit<DealMoney, "payments"> {
  readonly payments: ReadonlyArray<DealPayment & { readonly at: Date }>;
}

const firstAt = (d: DealRow) => d.payments.reduce<Date | null>((min, p) => (!min || p.at < min ? p.at : min), null);
const within = (t: Date | null, from: Date, to: Date) => !!t && t >= from && t < to;

/**
 * The deal as seen from one period: only the collections inside it. A «note» override (targetBase) is a fixed figure,
 * so it counts once, in the period of the first collection.
 */
export function inPeriod(d: DealRow, from: Date, to: Date): DealMoney {
  const payments = d.payments.filter((p) => within(p.at, from, to));
  return { ...d, payments, targetBase: d.targetBase == null ? null : within(firstAt(d), from, to) ? d.targetBase : 0 };
}

/** `achieved` goes into the target; `share` (his part of what was collected) is what the TL's percentage is taken from. */
export function periodFigures(salesId: string, deals: readonly DealRow[], from: Date, to: Date): { achieved: Piasters; share: Piasters; transactions: number } {
  const seen = deals.map((d) => inPeriod(d, from, to));
  return {
    achieved: targetAchieved(salesId, seen, () => 0),
    share: seen.filter(countsAsRevenue).reduce((s, d) => s + splitDeal(d, () => 0).filter((x) => x.salesId === salesId).reduce((a, x) => a + x.share, 0), 0),
    transactions: transactionsOf(salesId, deals.filter((d) => within(firstAt(d), from, to))),
  };
}

export const targetPercent = (achieved: Piasters, goal: Piasters): number => (goal > 0 ? (achieved / goal) * 100 : 0);

/**
 * M-12 · the KPI items «التارجت», «تارجت الفريق», «تارجت الشركة»: Σ achieved ÷ Σ goals over the months, as the targets
 * page reads a quarter (11.18): each month's goal is its own target, else the person's standing one. null = no goal.
 */
export function groupTargetPercent(
  people: readonly { readonly id: string; readonly standing: Piasters }[], months: readonly string[],
  goalOf: (id: string, month: string) => Piasters | undefined, deals: readonly DealRow[], from: Date, to: Date,
): number | null {
  const goal = people.reduce((s, p) => s + months.reduce((n, m) => n + (goalOf(p.id, m) ?? p.standing), 0), 0);
  if (!goal) return null;
  const got = people.reduce((s, p) => s + periodFigures(p.id, deals, from, to).achieved, 0);
  return Math.round(targetPercent(got, goal) * 10) / 10;
}

/** Demo clients.js «تحت المعدل»: below 60% of the share of the month gone by — the TL hears of it. */
// multiplied out, not divided: 25 ÷ 30 × 60 is 50.000…01 in floats, which flagged someone standing exactly on the line
export const behindPace = (percent: number, dayOfMonth: number, daysInMonth: number): boolean => percent * daysInMonth < dayOfMonth * 60;

/** «الترتيب»: highest achievement first; equal percentages share a rank. */
export function ranked<T extends { percent: number }>(rows: readonly T[]): Array<T & { rank: number }> {
  const sorted = [...rows].sort((a, b) => b.percent - a.percent);
  return sorted.map((r) => ({ ...r, rank: sorted.findIndex((x) => x.percent === r.percent) + 1 }));
}

const STATUS: Record<string, DealStatus> = {
  PENDING_REVIEW: "Pending Review", APPROVED: "Approved", PARTIALLY_COLLECTED: "Partially Collected", FULLY_COLLECTED: "Fully Collected", REJECTED: "Rejected", CANCELLED: "Cancelled",
};
/** A database Decimal (or its string): the NET and the remainder come straight from Prisma rows. */
type Dec = string | { toFixed(n: number): string };
/** A stored deal (sales.Deal, its participants and payments; decimals as strings) as the rules read it. */
export function dealRowOf(d: {
  status: string; commissionOwner: string; commissionClient: string; targetBase: string | null; offTarget: boolean; sellerSide?: string | null;
  participants: ReadonlyArray<{ employeeId: string; side: string; approved: boolean }>;
  /** `net` (client 2/12): what the salespeople are paid on; missing / null = recorded before, the whole amount */
  payments: ReadonlyArray<{ side: string; amount: string; receivedAt: Date; net?: Dec | null; closes?: boolean; rest?: Dec | null }>;
}): DealRow {
  const sellers = d.participants.filter((p) => p.side === "SELLER");
  return {
    status: STATUS[d.status] ?? "Pending Review", commissionOwner: fromDecimal(d.commissionOwner), commissionClient: fromDecimal(d.commissionClient),
    targetBase: d.targetBase == null ? null : fromDecimal(d.targetBase), offTarget: d.offTarget,
    buyers: d.participants.filter((p) => p.side === "BUYER").map((p) => p.employeeId), sellers: sellers.map((p) => p.employeeId),
    sellerApproved: sellers.every((p) => p.approved),
    sellerSide: d.sellerSide === "company" || d.sellerSide === "outside" ? d.sellerSide : null,
    payments: d.payments.map((p) => ({
      side: p.side === "client" ? "client" : "owner", amount: fromDecimal(p.amount), at: p.receivedAt,
      net: p.net == null ? null : fromDecimal(typeof p.net === "string" ? p.net : p.net.toFixed(2)), closes: !!p.closes, rest: p.rest == null ? null : fromDecimal(typeof p.rest === "string" ? p.rest : p.rest.toFixed(2)),
    })),
  };
}

/** A Cairo month "YYYY-MM" as [from, to) instants, its length, and the month before. */
export function monthBounds(month: string, cal: WorkCalendar = PLACES_CALENDAR): { from: Date; to: Date; days: number; prev: string } {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const iso = (yy: number, mm: number) => `${yy + Math.floor((mm - 1) / 12)}-${String(((mm - 1) % 12 + 12) % 12 + 1).padStart(2, "0")}`;
  return { from: dayStart(`${month}-01`, cal), to: dayStart(`${iso(y, m + 1)}-01`, cal), days: new Date(Date.UTC(y, m, 0)).getUTCDate(), prev: iso(y, m - 1) };
}

/** TL tiers as stored (Setting tlTiers): `below` null = «وأكتر». */
export const tlTiersOf = (v: unknown): TlTier[] =>
  Array.isArray(v) ? v.flatMap((t: { below?: unknown; percent?: unknown }) => (typeof t?.percent === "number" ? [{ below: typeof t.below === "number" ? t.below : Infinity, percent: t.percent }] : [])) : [];
