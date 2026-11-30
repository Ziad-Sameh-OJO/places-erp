/**
 * Ahmed Islam's dashboard on one page (management, 16 Nov; client 29/11: Safwat gets the same one): the period picked
 * (today / this week / a month / a quarter / a year / «من / إلى») against the previous one up to the same point, the
 * funnels, «محتاج انتباهك» and where the target should be today.
 */
import { PLACES_CALENDAR, type WorkCalendar, dayStart, isWorkingDay, localDate } from "./business-time.ts";
import { weekOf } from "./broadcasts.ts";
import { nextQuarter, previousQuarter } from "./kpi.ts";
import type { LeadStage } from "./leads.ts";
import type { Piasters } from "./money.ts";
import { quarterDays, quarterOfDay } from "./period.ts";

/** client 29/11: «اليوم · الأسبوع ده · شهر · ربع · سنة · من / إلى» */
export const DASH_PERIODS = ["today", "week", "month", "quarter", "year", "range"] as const;
export type DashPeriod = (typeof DASH_PERIODS)[number];
/** Which month ("2026-11"), quarter ("2026-Q4"), year ("2026") or days; none = the current one. */
export interface DashPick { month?: string; quarter?: string; year?: string; from?: string; to?: string }

/** The funnel's stages in order (Not Interested, No Answer, Hold and Cancellation are off the road to a deal). */
export const FUNNEL_STAGES = ["Fresh", "Interested", "Visit", "Meeting", "Near to Close", "Done Deal"] as const satisfies readonly LeadStage[];
/** client 29/11: the funnels are Rent's and Sale's; «Sale» is every type that is sold (Resale, Primary, Income). */
export const funnelOf = (leadType: string): "rent" | "sale" => (leadType === "Rent" ? "rent" : "sale");

/** «Near to Close» this many days without any action is «محتاج انتباهك» (setting dashboardStaleNearClose; client 29/11: 7, was 14). */
export const DEFAULT_STALE_NEAR_CLOSE_DAYS = 7;
/** client 29/11: a lead this many days without a comment or update from a person is «محتاج انتباهك». */
export const IDLE_LEAD_DAYS = 5;
/** …left out: the leads nobody works any more (closed, not interested, cancelled). */
export const IDLE_SKIPPED_STAGES = ["Done Deal", "Not Interested", "Cancellation"] as const satisfies readonly LeadStage[];
/** client 29/11: a deal over this many m² is «محتاج انتباهك». */
export const BIG_DEAL_SPACE = 500;
export const isBigDeal = (space: number): boolean => space > BIG_DEAL_SPACE;
/** client 29/11: installments overdue or due within this many days are «محتاج انتباهك». */
export const DUE_SOON_DAYS = 7;
/** The last Cairo day of «مستحق خلال 7 أيام» from today (today + 7, included). */
export const dueSoonEnd = (today: string): string => addDays(today, DUE_SOON_DAYS);

/** client 29/11 «رصيد عهدة نانسي / مختار»: the custody of the Office Manager's and Procurement's people, by their role. */
export const DASHBOARD_CUSTODY_ROLES = ["officemgr", "procurement"] as const;

export interface Window { from: Date; to: Date }

const DAY = 86_400_000;
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
const lastOfMonth = (month: string) => addDays(`${addDays(`${month}-28`, 4).slice(0, 7)}-01`, -1);

/** Cairo days, both included. */
export interface Days { from: string; to: string }

/**
 * The period picked and the previous comparable one as whole Cairo days: yesterday, last week, the month / quarter /
 * year before, and for «من / إلى» as many days right before it.
 */
export function periodDays(period: DashPeriod, now: Date, cal: WorkCalendar = PLACES_CALENDAR, pick: DashPick = {}): { current: Days; previous: Days } {
  const today = localDate(now, cal);
  if (period === "today") return { current: { from: today, to: today }, previous: { from: addDays(today, -1), to: addDays(today, -1) } };
  if (period === "week") {
    const w = weekOf(now);
    return { current: w, previous: { from: addDays(w.from, -7), to: addDays(w.to, -7) } };
  }
  if (period === "month") {
    const m = pick.month ?? today.slice(0, 7), prev = addDays(`${m}-01`, -1).slice(0, 7);
    return { current: { from: `${m}-01`, to: lastOfMonth(m) }, previous: { from: `${prev}-01`, to: lastOfMonth(prev) } };
  }
  if (period === "year") {
    const y = pick.year ?? today.slice(0, 4), p = String(Number(y) - 1);
    return { current: { from: `${y}-01-01`, to: `${y}-12-31` }, previous: { from: `${p}-01-01`, to: `${p}-12-31` } };
  }
  if (period === "range") {
    const from = pick.from ?? today, to = pick.to ?? from, n = daysBetween(from, to) + 1;
    return { current: { from, to }, previous: { from: addDays(from, -n), to: addDays(from, -1) } };
  }
  const q = pick.quarter ?? quarterOfDay(today);
  return { current: quarterDays(q), previous: quarterDays(previousQuarter(q)) };
}

/**
 * The period so far and the previous comparable one up to the same point: today vs yesterday at this time, the office
 * week / the month / the quarter / the year vs the one before for as long. A period that ended counts whole; the previous
 * one never runs into the current one (a 31-day month after a 30-day one stops at its end).
 */
export function comparisonWindows(period: DashPeriod, now: Date, cal: WorkCalendar = PLACES_CALENDAR, pick: DashPick = {}): { current: Window; previous: Window } {
  const d = periodDays(period, now, cal, pick);
  const from = dayStart(d.current.from, cal), end = dayStart(addDays(d.current.to, 1), cal), prevFrom = dayStart(d.previous.from, cal);
  const to = new Date(Math.min(Math.max(now.getTime(), from.getTime()), end.getTime()));
  const prevTo = new Date(Math.min(prevFrom.getTime() + (to.getTime() - from.getTime()), from.getTime()));
  return { current: { from, to }, previous: { from: prevFrom, to: prevTo } };
}

/** The quarters a span of Cairo days touches ("2026-Q3", "2026-Q4"), in order: «مين خد Threshold» in the period. */
export function quartersBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let q = quarterOfDay(from), last = quarterOfDay(to); q <= last; q = nextQuarter(q)) out.push(q);
  return out;
}

/** Working days (no Friday, no official holiday) from `from` to `to`, Cairo days, both included. */
export function workingDays(from: string, to: string, cal: WorkCalendar = PLACES_CALENDAR): number {
  let n = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) if (isWorkingDay(d, cal)) n++;
  return n;
}

/**
 * The target line: «المفروض نكون هنا النهارده» = goal × working days gone (today included) ÷ the period's working days,
 * and «محتاجين X في اليوم» = what's left ÷ the working days left (today included). perDay null = no day left, or done.
 */
export function targetPace(t: { goal: Piasters; achieved: Piasters; from: string; to: string; today: string }, cal: WorkCalendar = PLACES_CALENDAR): { expected: Piasters; perDay: Piasters | null } {
  const total = workingDays(t.from, t.to, cal);
  if (!total || t.goal <= 0) return { expected: 0, perDay: null };
  const upTo = (d: string) => (d < t.from ? 0 : workingDays(t.from, d < t.to ? d : t.to, cal));
  const expected = Math.round((t.goal * upTo(t.today)) / total);
  const left = total - upTo(addDays(t.today, -1)), missing = t.goal - t.achieved;
  return { expected, perDay: left > 0 && missing > 0 ? Math.ceil(missing / left) : null };
}

/** The share of one stage's count the next one has (Interested 40 → Visit 10 = 25%), one decimal; null with nothing to divide. */
export const conversionRate = (from: number, to: number): number | null => (from > 0 ? Math.round((to / from) * 1000) / 10 : null);

/** A team's colour by its quarter percent: green from 100%, amber 70–99%, red under 70% (no target = red). */
export const teamTone = (percent: number | null): "ok" | "warn" | "bad" => (percent == null ? "bad" : percent >= 100 ? "ok" : percent >= 70 ? "warn" : "bad");

/**
 * client 29/11 «التحصيل»: the installments expected, overdue first (the oldest first), then by their day.
 */
export const overdueFirst = <T extends { dueOn: string; state: string }>(rows: readonly T[]): T[] =>
  [...rows].sort((a, b) => Number(b.state === "late") - Number(a.state === "late") || a.dueOn.localeCompare(b.dueOn));

/** client 29/11 «ترتيب السيلز»: every salesperson by the money he brought in, most first (then by his target %). */
export const rankByAchieved = <T extends { achieved: Piasters; percent: number | null }>(rows: readonly T[]): T[] =>
  [...rows].sort((a, b) => b.achieved - a.achieved || (b.percent ?? -1) - (a.percent ?? -1));

/**
 * client 29/11 «عدد السيلز اللي أخدوا Block leads», as RECA reads it (to be confirmed by the client): a block is a batch
 * of leads handed to one salesperson by hand in one action (the leads list's bulk «حوّل لسيلز…»), never the rotation;
 * one lead moved alone isn't a block.
 */
export const BLOCK_MIN_LEADS = 2;
/** One lead of a hand batch (its audit row): the batch it came in, the salesperson it went to, who moved it, when. */
export interface BatchMove { batch: string; toId: string; byUserId: string; at: Date }
export interface LeadBlock { toId: string; byUserId: string; at: Date; leads: number }

/** The blocks among the batch moves (2+ leads to the same salesperson in one action), newest first. */
export function leadBlocks(moves: readonly BatchMove[]): LeadBlock[] {
  const blocks = new Map<string, LeadBlock>();
  for (const m of moves) {
    const key = `${m.batch} ${m.toId}`, b = blocks.get(key);
    if (!b) blocks.set(key, { toId: m.toId, byUserId: m.byUserId, at: m.at, leads: 1 });
    else { b.leads++; if (m.at < b.at) b.at = m.at; }
  }
  return [...blocks.values()].filter((b) => b.leads >= BLOCK_MIN_LEADS).sort((a, b) => b.at.getTime() - a.at.getTime());
}
