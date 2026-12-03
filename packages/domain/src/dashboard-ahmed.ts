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

/** The funnel's rows in order (client 2/12: No Answer and Not Interested shown after Fresh; Hold and Cancellation aren't). */
export const FUNNEL_STAGES = ["Fresh", "No Answer", "Not Interested", "Interested", "Visit", "Meeting", "Near to Close", "Done Deal"] as const satisfies readonly LeadStage[];
/** Shown, but off the road to a deal: no «% للي بعدها» on them, and Fresh's is into Interested. */
const OFF_ROAD = new Set<string>(["No Answer", "Not Interested"]);

/** The funnel's rows from the counts in FUNNEL_STAGES order: each road stage's share in the next road stage. */
export function funnelSteps(counts: readonly number[]): { stage: (typeof FUNNEL_STAGES)[number]; count: number; next: number | null }[] {
  const road = FUNNEL_STAGES.flatMap((s, i) => (OFF_ROAD.has(s) ? [] : [i]));
  return FUNNEL_STAGES.map((stage, i) => {
    const after = road[road.indexOf(i) + 1];
    return { stage, count: counts[i] ?? 0, next: OFF_ROAD.has(stage) || after == null ? null : conversionRate(counts[i] ?? 0, counts[after] ?? 0) };
  });
}
/** client 29/11: the funnels are Rent's and Sale's; «Sale» is every type that is sold (Resale, Primary, Income). */
export const funnelOf = (leadType: string): "rent" | "sale" => (leadType === "Rent" ? "rent" : "sale");
const SALE_TYPES = new Set(["Resale", "Primary", "Income"]);
/**
 * client 2/12 «Rent X · Sale Y» under the strip's counts: by type, Sale = Resale + Primary + Income (the funnels'
 * grouping). A lead with no type yet is in the total only, so rent + sale can be less than it.
 */
export function rentSale(rows: readonly { type: string; count: number }[]): { total: number; rent: number; sale: number } {
  const of = (keep: (type: string) => boolean) => rows.filter((r) => keep(r.type)).reduce((n, r) => n + r.count, 0);
  return { total: of(() => true), rent: of((t) => t === "Rent"), sale: of((t) => SALE_TYPES.has(t)) };
}

/**
 * client 2/12 «Inventory» card: the new units by area group, in the client's order («نيو كايرو، المعادي، شيراتون أو مصر
 * الجديدة، مدينة نصر، زايد أكتوبر»), matched on the unit's area as typed (trimmed; أ / إ / آ and ى read alike). Any other
 * area, or none, is «مناطق تانية».
 */
export const UNIT_AREA_GROUPS = {
  newCairo: ["القاهرة الجديدة", "التجمع الخامس"], // ar-only: area names as typed on the units, matched, never shown
  maadi: ["المعادي"], // ar-only: matched
  heliopolis: ["شيراتون", "مصر الجديدة"], // ar-only: matched
  nasrCity: ["مدينة نصر"], // ar-only: matched
  zayed: ["الشيخ زايد", "أكتوبر", "6 أكتوبر"], // ar-only: matched
} as const;
export type AreaGroup = keyof typeof UNIT_AREA_GROUPS | "other";
const plain = (s: string) => s.trim().replace(/\s+/g, " ").replace(/[أإآ]/g, "ا").replace(/ى/g, "ي");
const GROUP_OF = new Map(Object.entries(UNIT_AREA_GROUPS).flatMap(([g, areas]) => areas.map((a) => [plain(a), g as AreaGroup] as const)));
export const areaGroupOf = (area: string | null | undefined): AreaGroup => GROUP_OF.get(plain(area ?? "")) ?? "other";

/**
 * The card's two tables, Rent and Sale (a unit counts on its own type, not its second sheet's): each group's new units
 * in order, «مناطق تانية» only when there are some, and the total.
 */
export function unitsByArea(rows: readonly { type: string; area: string | null; count: number }[]) {
  const table = (side: "rent" | "sale") => {
    const mine = rows.filter((r) => funnelOf(r.type) === side);
    const of = (g: AreaGroup) => mine.filter((r) => areaGroupOf(r.area) === g).reduce((n, r) => n + r.count, 0);
    const groups = ([...Object.keys(UNIT_AREA_GROUPS), "other"] as AreaGroup[]).map((group) => ({ group, count: of(group) }));
    return { rows: groups.filter((g) => g.group !== "other" || g.count > 0), total: mine.reduce((n, r) => n + r.count, 0) };
  };
  return { rent: table("rent"), sale: table("sale") };
}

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

/**
 * client 29/11 «رصيد عهدة نانسي / مختار» (+ 2/12 «عهدة أحمد أشرف»): the custody of the Office Manager's, Procurement's
 * and the accountant's people, by their role, in this order.
 */
export const DASHBOARD_CUSTODY_ROLES = ["officemgr", "procurement", "accountant"] as const;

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

/** client 2/12 «% KPIs» of a team: its people's KPI card scores averaged (one decimal); someone with no card is left out, nobody = null. */
export function teamKpi(scores: readonly (number | null)[]): number | null {
  const s = scores.filter((x): x is number => x != null);
  return s.length ? Math.round((s.reduce((n, x) => n + x, 0) / s.length) * 10) / 10 : null;
}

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

/**
 * client 2/12 «كل رقم لوحده»: the numbers strip's tiles, each its own card to move, resize or hide, in today's order: the
 * company's totals, then the period's. A tile with nothing to show on a page (Seats, the money on the TL's) is just not there.
 */
export const STRIP_TILES = [
  "allLeads", "allDeals", "seats", "leads", "visits", "meetings", "nearClose", "doneDeals", "approach", "farming", "units", "collected", "received", "expenses", "paid",
] as const;
/** A layout saved before the tiles were cards had the whole strip as one item: it stands for every tile, in today's order. */
const OLD_STRIP = "strip";

/**
 * client 2/12 «رتّب الداشبورد»: each owner arranges his own page (like an iPhone's home screen): the cards' order, their
 * size and which are hidden. The cards in today's order; a size is the card's width on a laptop (a phone shows every
 * card full width).
 */
export const DASH_CARDS = [...STRIP_TILES, "targets", "rentFunnel", "saleFunnel", "collections", "inventory", "attention", "teams", "ranking", "income", "money", "marketing", "advances", "purchases", "penalties", "seatsDue"] as const;
/**
 * client 2/12 «Nancy Dashboard»: the Office Manager's page — today's attendance first, her team's tasks second, the
 * Showings / Meetings / Farming lists, then Ahmed's cards without «Marketing» (crossed out on her sketch).
 */
export const NANCY_CARDS = [
  "attendance", "teamTasks", ...STRIP_TILES, "attention", "visitsList", "meetingsList", "farmingList", "targets", "teams", "ranking", "money", "advances",
  "inventory", "rentFunnel", "saleFunnel", "collections", "income", "purchases", "penalties", "seatsDue",
] as const;
/**
 * client 2/12 «داشبورد التيم ليدر»: the owners' look with his team only — today's attendance, the requests waiting for
 * him, the strip, his people's Showings / Meetings / Farming lists, «محتاج انتباهك», the quarter's target, his people and their ranking, the funnels, the collections, the
 * inventory and the penalties. No money, purchases or marketing cards.
 */
export const TL_CARDS = [
  "attendance", "approvals", ...STRIP_TILES, "visitsList", "meetingsList", "farmingList", "attention", "targets", "teams", "ranking", "rentFunnel", "saleFunnel", "collections", "inventory", "penalties", "seatsDue",
] as const;
/**
 * Every card any dashboard has (what a saved layout may name), and the old «strip» (a tab opened before the tiles were
 * cards may still send it; mergeDashLayout turns it into the tiles, so it never comes back).
 */
export const ALL_DASH_CARDS = [...new Set<string>([...DASH_CARDS, ...NANCY_CARDS, ...TL_CARDS, OLD_STRIP])] as [DashCard, ...DashCard[]];
export type DashCard = (typeof DASH_CARDS)[number] | (typeof NANCY_CARDS)[number] | (typeof TL_CARDS)[number];
/** The cards of a layout's page, in the order it ships. */
export const dashCardsOf = (layout: string): readonly DashCard[] => (layout === "nancy" ? NANCY_CARDS : layout === "tl" ? TL_CARDS : DASH_CARDS);
export const DASH_SIZES = ["s", "m", "l", "full"] as const;
export type DashSize = (typeof DASH_SIZES)[number];
/** One card on someone's page; `size: null` = the card's own width (the page as it was before anyone arranged it). */
export interface DashCardLayout { id: DashCard; size: DashSize | null; hidden: boolean }

/**
 * The page from a saved layout: the saved cards in their order (an id no longer known, or a repeat, is dropped), then
 * every card added since at the end, at its own size. Nothing saved = today's page. An old «strip» becomes its tiles
 * right where it was, at their own size, hidden if it was.
 */
export function mergeDashLayout(saved: readonly { id: string; size?: DashSize | null; hidden?: boolean }[] | null, cards: readonly DashCard[] = DASH_CARDS): DashCardLayout[] {
  const known = new Set<string>(cards), seen = new Set<string>(), out: DashCardLayout[] = [];
  const tiles = (hidden?: boolean) => STRIP_TILES.map((id) => ({ id, size: null, hidden: !!hidden }));
  for (const c of (saved ?? []).flatMap((x) => (x.id === OLD_STRIP ? tiles(x.hidden) : [x]))) {
    if (!known.has(c.id) || seen.has(c.id)) continue;
    seen.add(c.id);
    out.push({ id: c.id as DashCard, size: c.size ?? null, hidden: !!c.hidden });
  }
  for (const id of cards) if (!seen.has(id)) out.push({ id, size: null, hidden: false });
  return out;
}

/**
 * client 2/12 «دخل السيلز»: what each salesperson / Team Leader got. `hold` = his 21103 balance now (commission
 * booked, not paid yet); `payroll` = each salary voucher of the period: the net paid and that month's KPI reward
 * (11.6, + only; a deduction is already off the net). The reward is counted as «مكافآت», the rest of the net as «مرتبات».
 */
export interface SalesIncome { hold: Piasters; total: Piasters; commissions: Piasters; salaries: Piasters; rewards: Piasters }
export function salesIncome(i: { hold: Piasters; commissions: Piasters; payroll: readonly { net: Piasters; kpi: Piasters }[] }): SalesIncome {
  const rewards = i.payroll.reduce((s, p) => s + Math.min(Math.max(0, p.kpi), Math.max(0, p.net)), 0);
  const net = i.payroll.reduce((s, p) => s + p.net, 0);
  return { hold: i.hold, total: i.commissions + net, commissions: i.commissions, salaries: net - rewards, rewards };
}
/** The totals row. */
export const incomeTotals = (rows: readonly SalesIncome[]): SalesIncome =>
  rows.reduce((t, r) => ({ hold: t.hold + r.hold, total: t.total + r.total, commissions: t.commissions + r.commissions, salaries: t.salaries + r.salaries, rewards: t.rewards + r.rewards }),
    { hold: 0, total: 0, commissions: 0, salaries: 0, rewards: 0 });
