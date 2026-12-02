/**
 * Client 2/12 · «Checklist» on «مهامي النهارده»: each person's own lists (not a to-do list). A repeating list starts
 * clean every period — ticks clear, counts go back to 0 — and the past periods stay as its history («اللي فات»).
 * A period is a key: "2026-12-02" (day), "W2026-11-28" (the week's Saturday), "2026-12" (month), "2026-Q4" (quarter).
 */
import { quarterOfDay } from "./period.ts";

export const CHECKLIST_REPEATS = ["once", "day", "week", "month", "quarter"] as const;
export type ChecklistRepeat = (typeof CHECKLIST_REPEATS)[number];

/** The Saturday a Cairo day's week starts on: the office's week is Saturday to Friday (as broadcasts' weekOf). */
export function weekStart(day: string): string {
  const t = Date.parse(`${day}T00:00:00Z`);
  const back = (new Date(t).getUTCDay() + 1) % 7; // Saturday → 0
  return new Date(t - back * 86_400_000).toISOString().slice(0, 10);
}

/** The period a Cairo day ("YYYY-MM-DD", from localDate(now)) falls in for a list that repeats so. */
export function periodKey(repeat: ChecklistRepeat, day: string): string {
  switch (repeat) {
    case "once": return "once";
    case "day": return day;
    case "week": return `W${weekStart(day)}`;
    case "month": return day.slice(0, 7);
    case "quarter": return quarterOfDay(day);
  }
}

export interface ChecklistItemState { kind: "tick" | "count"; target: number | null; done: boolean; count: number }

/** An item is finished when it's ticked, or its count reached the target. */
export const itemDone = (i: ChecklistItemState): boolean => (i.kind === "count" ? i.count >= (i.target ?? 1) : i.done);

/** The list's «3/5 · 60%»: finished items out of all of them. */
export function checklistProgress(items: readonly ChecklistItemState[]): { done: number; total: number; percent: number } {
  const done = items.filter(itemDone).length;
  return { done, total: items.length, percent: items.length ? Math.round((done / items.length) * 100) : 0 };
}
