/**
 * Finance (client 2/12): «Seats» stays off Places' chart of accounts, but any date coming up in its accounts sheet — money
 * we collect, money we pay, a contract ending, an annual increase, anything — shows on the Places dashboard and as a
 * notification, labelled «Seats». The sheet is free-form, so the accountant tells each date column what it means; a
 * date column he never set still alerts as «تاني» under its own name.
 */
import { formatEGP, fromDecimal } from "./money.ts";
import { addMonths } from "./contracts.ts";
import { type WorkCalendar, isWorkingDay } from "./business-time.ts";

export const SEAT_DUE_KINDS = ["collect", "pay", "contractEnd", "increase", "other"] as const;
export type SeatDueKind = (typeof SEAT_DUE_KINDS)[number];
export const SEAT_DUE_KIND_LABELS: Record<SeatDueKind, string> = { collect: "تحصيل", pay: "دفع", contractEnd: "نهاية عقد", increase: "زيادة سنوية", other: "تاني" };
/** How often the date comes back: the next occurrence on/after today is the one due. */
export const SEAT_REPEATS = ["once", "monthly", "quarterly", "yearly"] as const;
export type SeatRepeat = (typeof SEAT_REPEATS)[number];
export const SEAT_REPEAT_LABELS: Record<SeatRepeat, string> = { once: "مرة واحدة", monthly: "كل شهر", quarterly: "كل 3 شهور", yearly: "كل سنة" };
const MONTHS: Record<SeatRepeat, number> = { once: 0, monthly: 1, quarterly: 3, yearly: 12 };
/** A collection or payment stays on the card (as «فات ميعاده») this many days after its day. */
export const SEAT_OVERDUE_DAYS = 7;

export const defaultRepeat = (kind: SeatDueKind): SeatRepeat => (kind === "increase" ? "yearly" : "once");
export const defaultAlertDays = (kind: SeatDueKind): number => (kind === "contractEnd" || kind === "increase" ? 30 : 7);

export interface SeatDueColumn {
  id: string; name: string; type: string; fixed: string | null;
  dueKind?: SeatDueKind | null; amountColumnId?: string | null; repeat?: SeatRepeat | null; alertDays?: number | null;
}
export interface SeatDueItem {
  rowId: string; columnId: string;
  /** the row's name: its first text cell, else its «المساحة» */
  label: string;
  column: string;
  kind: SeatDueKind;
  /** this occurrence's day, YYYY-MM-DD */
  dueOn: string;
  /** negative = passed (only a collection or a payment, up to SEAT_OVERDUE_DAYS) */
  daysLeft: number;
  /** a decimal string from the column picked as its amount */
  amount: string | null;
}

const DAY = 86_400_000;
const ms = (d: string) => Date.parse(`${d}T00:00:00Z`);
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

/**
 * Every occurrence of `anchor` (repeating every `step` months; 0 = once) from `from` to `to`, inclusive. Each is counted
 * from the anchor (addMonths clamps the 31st to a shorter month's last day, and the next month is the 31st again).
 */
function occurrences(anchor: string, step: number, from: string, to: string): string[] {
  if (!step) return anchor >= from && anchor <= to ? [anchor] : [];
  const [ay, am] = anchor.split("-").map(Number) as [number, number];
  const [fy, fm] = from.split("-").map(Number) as [number, number];
  // start a step before `from`'s month so the clamped day is never skipped
  let k = Math.max(0, Math.floor(((fy - ay) * 12 + (fm - am)) / step) - 1);
  const out: string[] = [];
  for (let d = addMonths(anchor, k * step); d <= to; d = addMonths(anchor, ++k * step)) if (d >= from) out.push(d);
  return out;
}

/** The row's name on the card and in the notification. */
export function seatRowLabel(columns: readonly Pick<SeatDueColumn, "id" | "type" | "fixed">[], cells: Record<string, string>, index: number): string {
  const text = columns.find((c) => c.type === "text" && cells[c.id]?.trim());
  if (text) return cells[text.id]!.trim();
  const space = columns.find((c) => c.fixed === "space");
  return space && cells[space.id] ? `${cells[space.id]} م²` : `صف ${index + 1}`;
}

/**
 * The first of the days off right before `today` (`today` itself when the day before was a working day): the alerts job
 * rests on a day off, so a date that fell on one is still due on the next working day, late (at most `max` days back).
 */
export function restedSince(today: string, cal: WorkCalendar, max = 31): string {
  let since = today;
  for (let i = 0; i < max; i++) {
    const before = iso(ms(since) - DAY);
    if (isWorkingDay(before, cal)) break;
    since = before;
  }
  return since;
}

/**
 * What's coming up in the sheet on `today` (a Cairo day): each date cell's occurrences from today up to its column's
 * «نبّه قبلها بـ» days ahead, plus a collection or payment up to 7 days late. Sorted by day. `since` (the alerts job:
 * restedSince) adds what fell on the days off before today, whatever its kind, so its on-the-day alert goes out late.
 */
export function seatsDue(columns: readonly SeatDueColumn[], rows: readonly { id: string; cells: Record<string, string> }[], today: string, since = today): SeatDueItem[] {
  const out: SeatDueItem[] = [];
  for (const col of columns.filter((c) => c.type === "date")) {
    const kind = col.dueKind ?? "other";
    const step = MONTHS[col.repeat ?? defaultRepeat(kind)];
    const ahead = col.alertDays ?? defaultAlertDays(kind);
    const late = kind === "collect" || kind === "pay" ? SEAT_OVERDUE_DAYS : 0;
    const overdue = iso(ms(today) - late * DAY);
    const from = since < overdue ? since : overdue, to = iso(ms(today) + ahead * DAY);
    rows.forEach((row, i) => {
      const anchor = row.cells[col.id];
      if (!anchor || !/^\d{4}-\d{2}-\d{2}$/.test(anchor)) return;
      const amount = (col.amountColumnId && row.cells[col.amountColumnId]) || null;
      for (const dueOn of occurrences(anchor, step, from, to)) {
        out.push({ rowId: row.id, columnId: col.id, label: seatRowLabel(columns, row.cells, i), column: col.name, kind, dueOn, daysLeft: Math.round((ms(dueOn) - ms(today)) / DAY), amount });
      }
    });
  }
  return out.sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.label.localeCompare(b.label));
}

/** «هنحصل 50,000 ج.م» · «هندفع …» · «عقد هينتهي» · «زيادة سنوية» · the column's own name for «تاني». */
export function seatDueWhat(i: Pick<SeatDueItem, "kind" | "amount" | "column">): string {
  const amt = i.amount ? formatEGP(fromDecimal(i.amount)) : null;
  if (i.kind === "collect") return amt ? `هنحصل ${amt}` : "تحصيل";
  if (i.kind === "pay") return amt ? `هندفع ${amt}` : "دفع";
  if (i.kind === "contractEnd") return "عقد هينتهي";
  if (i.kind === "increase") return amt ? `زيادة سنوية ${amt}` : "زيادة سنوية";
  return i.column;
}

/** The notification: «Seats · هنحصل 50,000 ج.م · Unit 12 · ميعاد الإيجار · ميعاده 10/12». */
export function seatDueText(i: SeatDueItem): string {
  const [, m, d] = i.dueOn.split("-");
  const parts = ["Seats", seatDueWhat(i), i.label, ...(i.kind === "other" ? [] : [i.column])];
  return [...parts, `ميعاده ${Number(d)}/${Number(m)}`, ...(i.daysLeft < 0 ? ["فات ميعاده"] : [])].join(" · ");
}
