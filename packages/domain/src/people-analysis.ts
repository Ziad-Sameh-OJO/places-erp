/**
 * Client 17/12 «تحليل الموظفين»: one employee over a period — attendance, leaves, tasks, tickets, KPIs and (a
 * salesperson) the leads and the target, month by month for the chart. The counting rules live here.
 */

/** The months a period touches, «YYYY-MM», oldest first; at most `max` (the newest ones) so the chart stays readable. */
export function analysisMonths(from: string, to: string, max = 12): string[] {
  if (from > to) return [];
  const out: string[] = [];
  let [y, m] = from.slice(0, 7).split("-").map(Number) as [number, number];
  const end = to.slice(0, 7);
  for (let s = `${y}-${String(m).padStart(2, "0")}`; s <= end; ) {
    out.push(s);
    m += 1;
    if (m > 12) { m = 1; y += 1; }
    s = `${y}-${String(m).padStart(2, "0")}`;
  }
  return out.slice(-max);
}

/** «2026-11» → «2026-Q4»: the KPI card's quarter. */
export const quarterOfMonth = (month: string): string => `${month.slice(0, 4)}-Q${Math.ceil(Number(month.slice(5, 7)) / 3)}`;

export interface AttendanceLine { kind: string; lateMinutes: number; deduction: number }
export interface AttendanceSummary { days: number; absent: number; late: number; lateMinutes: number; excuses: number; forgot: number; deductionDays: number }

/**
 * The attendance days of the period: «غياب» is ABSENT only (a DAY_OFF HR gave is never an absence, 15 Nov); «تأخير»
 * is a day with late minutes that wasn't excused (an Excuse covers its own lateness).
 */
export function attendanceSummary(rows: readonly AttendanceLine[]): AttendanceSummary {
  const s: AttendanceSummary = { days: rows.length, absent: 0, late: 0, lateMinutes: 0, excuses: 0, forgot: 0, deductionDays: 0 };
  for (const r of rows) {
    if (r.kind === "ABSENT") s.absent += 1;
    if (r.kind === "EXCUSE") s.excuses += 1;
    if (r.kind === "FORGOT") s.forgot += 1;
    if (r.lateMinutes > 0 && r.kind !== "EXCUSE") { s.late += 1; s.lateMinutes += r.lateMinutes; }
    s.deductionDays += r.deduction;
  }
  s.deductionDays = Math.round(s.deductionDays * 100) / 100;
  return s;
}

export interface TaskLine { status: string; dueOn: string; doneAt: string | null }
export interface TasksSummary { assigned: number; done: number; onTime: number; overdue: number }

/** His tasks due in the period: done, done by their day (Cairo), and the ones past their day still not done. */
export function tasksSummary(rows: readonly TaskLine[], today: string): TasksSummary {
  const s: TasksSummary = { assigned: rows.length, done: 0, onTime: 0, overdue: 0 };
  for (const r of rows) {
    if (r.status === "done") {
      s.done += 1;
      if (r.doneAt && r.doneAt <= r.dueOn) s.onTime += 1;
    } else if (r.dueOn < today) s.overdue += 1;
  }
  return s;
}

/** The average of the numbers that exist (a month with no figure isn't a 0); null when none does. */
export function averageOf(values: readonly (number | null)[]): number | null {
  const has = values.filter((v): v is number => v !== null);
  return has.length ? Math.round((has.reduce((a, b) => a + b, 0) / has.length) * 10) / 10 : null;
}
