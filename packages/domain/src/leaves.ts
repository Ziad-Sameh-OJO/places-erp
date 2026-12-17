/**
 * M-05 · leaves (7.5; M-05 3.1–3.2, 0.9): request → Team Leader → HR, balances per type from the settings
 * (`leaveTypes`), a reminder after 24 hours and an escalation after 48; sick and emergency leave are recorded after the
 * return, with a document.
 */
/** Fridays and Saturdays inside a leave don't come off the balance (client 29/11). Only for leave: the working calendar
 *  (business-time) still has Saturday as a working day for the SLAs. Official holidays inside a leave don't come off
 *  it either: they are a day off for everyone, with no deduction (client 14/12). */
export const LEAVE_OFF_DAYS: readonly number[] = [5, 6];
/** An official holiday, «من … لحد …» (YYYY-MM-DD). */
export interface HolidayRange { from: string; to: string }
/** The days of [from, to] that come off the balance: every day except `LEAVE_OFF_DAYS` and the official holidays. */
export function leaveDays(from: string, to: string, holidays: readonly HolidayRange[] = []): number {
  let n = 0;
  for (let d = Date.parse(`${from}T00:00:00Z`), end = Date.parse(`${to}T00:00:00Z`); d <= end; d += 86_400_000) {
    const iso = new Date(d).toISOString().slice(0, 10);
    if (!LEAVE_OFF_DAYS.includes(new Date(d).getUTCDay()) && !holidays.some((h) => h.from <= iso && iso <= h.to)) n++;
  }
  return n;
}

/**
 * Whose turn it is to decide a leave / Excuse request, or null. Nobody decides their own request; an HR employee's
 * own request goes to the Office Manager, who decides it in one step (client 29/11: «نانسي توافق»). Otherwise the
 * Team Leader (or HR when there's none) first, then HR.
 */
export const HR_REQUESTS_APPROVER = "officemgr";
export interface RequestStage { stage: "tl" | "hr" | null; ownerUserId: string | null; ownerIsHr: boolean; tlUserId: string | null }
export interface Decider { id: string; hr: boolean; officeManager: boolean }
export function decisionTurn(r: RequestStage, me: Decider): "tl" | "hr" | "office" | null {
  if (!r.stage || r.ownerUserId === me.id) return null;
  if (r.ownerIsHr) return r.stage === "tl" && me.officeManager ? "office" : null;
  if (r.stage === "tl") return r.tlUserId === me.id || (!r.tlUserId && me.hr) ? "tl" : null;
  return me.hr ? "hr" : null;
}

/** Sick and emergency leave are recorded after coming back, with a document (0.9). */
export const afterReturn = (type: string): boolean => /مرض|طوارئ|عارض/.test(type);

/** «شغل من بره / عذر غياب» (M-05, 7.3): the Head approves, then HR confirms; no balance, asked before or after the day. */
export const OUTSIDE_REQUESTS = ["شغل من بره", "عذر غياب"] as const;
export const isOutsideRequest = (type: string): boolean => (OUTSIDE_REQUESTS as readonly string[]).includes(type);

export interface LeaveAsk { type: string; from: string; to: string; today: string; left: number; hasDocument: boolean; holidays?: readonly HolidayRange[] }
/** Why the request can't be sent, or null. */
export function leaveProblem(a: LeaveAsk): string | null {
  if (a.from > a.to) return "«من» لازم تبقى قبل «لحد»";
  if (isOutsideRequest(a.type)) return null;
  if (afterReturn(a.type)) {
    if (!a.hasDocument) return `الإجازة ${a.type} بتتسجّل بمستند`;
  } else if (a.from < a.today) return "الطلب بيتعمل قبل الإجازة";
  const n = leaveDays(a.from, a.to, a.holidays);
  if (n > a.left) return `الرصيد ${a.left} يوم بس`;
  return null;
}

/** A request still at the Team Leader: remind after 24 hours, escalate after 48. */
export function leaveChase(sentAt: Date, now: Date, done: { reminded: boolean; escalated: boolean }): "remind" | "escalate" | null {
  const h = (now.getTime() - sentAt.getTime()) / 3_600_000;
  if (h >= 48 && !done.escalated) return "escalate";
  if (h >= 24 && !done.reminded) return "remind";
  return null;
}

/**
 * Days of [from, to] that fall inside [monthStart, monthEnd] (the monthly balance report), counted as the request's own
 * total is: an official holiday inside it isn't a leave day (client 14/12).
 */
export function daysWithin(from: string, to: string, start: string, end: string, holidays: readonly HolidayRange[] = []): number {
  const a = from > start ? from : start, b = to < end ? to : end;
  return a > b ? 0 : leaveDays(a, b, holidays);
}
