import { z } from "zod";
import { CalendarDay, Money } from "./common.ts";

/** M-05 · the employee file (7.1): what HR writes about each person (3.1). */
export interface EmployeeRow {
  id: string; userId: string; name: string; jobTitle: string; department: string; partTime: boolean;
  salary: string; target: string; commissionPct: string; quarterBonus: string; leaveBalance: number; customTiers: boolean;
  /** «طريقة الدفع» (client 2/12): a value of the payMethods list, null = not set yet */
  payMethod: string | null;
}
export interface EmployeeFile extends EmployeeRow {
  email: string; manager: { id: string; name: string } | null; team: string | null; joinedAt: string | null;
  partTimeDeductions: boolean; deductionTiers: { quarterFrom: number; halfFrom: number; dayFrom: number } | null; fixedSchedule: string | null;
  /**
   * 7.16 (demo hr.js empDrawer): this month's late minutes, deduction days and Excuses (not rejected), the annual leave
   * left of its total this year, and what's still owed on their advances (131…, decimal string).
   */
  month: { lateMinutes: number; deductionDays: number; excuses: number; leaveLeft: number; leaveTotal: number; advance: string };
}
/** 7.15 (demo hr.js emps()): «آخر 1-to-1» (null = «مفيش») and «حل HR» — the first open action, red once its day came. */
export interface EmployeeListRow extends EmployeeRow { lastOneOnOne: string | null; hrAction: { due: string; overdue: boolean } | null }
export interface EmployeesView { items: EmployeeListRow[]; departments: string[] }

export const EmployeeFilters = z.object({ q: z.string().trim().max(80).optional(), department: z.string().max(80).optional() });
export type EmployeeFilters = z.infer<typeof EmployeeFilters>;

const Tiers = z.object({ quarterFrom: z.number().int(), halfFrom: z.number().int(), dayFrom: z.number().int() });
/** «البيانات» (demo empEdit): salary is required; tiers null = the company's default tiers. */
export const EmployeePatch = z.object({
  salary: Money,
  target: Money.optional(),
  commissionPct: z.number().min(0).max(100).optional(),
  /** client 14/12: the operations' fixed bonus, due every quarter */
  quarterBonus: Money.optional(),
  partTime: z.boolean().optional(),
  partTimeDeductions: z.boolean().optional(),
  leaveBalance: z.number().int().min(0).max(60).optional(),
  joinedAt: CalendarDay.nullable().optional(),
  deductionTiers: Tiers.nullable().optional(),
  fixedSchedule: z.string().trim().max(120).nullable().optional(),
  payMethod: z.string().trim().max(80).nullable().optional(),
});
export type EmployeePatch = z.infer<typeof EmployeePatch>;

/* ---- 7.2 · 7.10 · 7.12 · attendance ---- */
export interface AttendanceRowView {
  id: string; employeeId: string; name: string; department: string; day: string; checkIn: string | null; checkOut: string | null;
  /** 7.3: the Visit that started the day (HR sees it and the real fingerprint); `confirmForgot` = «نسي البصمة» waiting for HR */
  visitAt: string | null; confirmForgot: boolean;
  lateMinutes: number; deduction: number; deductionAmount: string; label: string; source: string; customTiers: boolean; fixedSchedule: string | null;
  /** «الموظفين النهارده» (HR, 15 Nov): the day's chip, and HR's decision when they didn't punch (null = a real day) */
  status: "present" | "late" | "absent" | "off"; decided: DayDecision | null;
}
/** «حضور النهارده»: the day's rows, who didn't check in (a working day only), the unmatched names waiting for HR. */
export interface AttendanceDayView {
  day: string; working: boolean; holiday: string | null; rows: AttendanceRowView[]; missing: { employeeId: string; name: string; department: string }[];
  unmatched: { id: string; name: string; day: string; checkIn: string | null }[];
  totals: { present: number; late: number; deductions: string };
}
export const AttendanceDayQuery = z.object({ day: CalendarDay.optional() });
/** «تصدير الحضور»: the day on the screen, with its name search. */
export const AttendanceExport = AttendanceDayQuery.extend({ q: z.string().trim().max(80).optional() });
export type AttendanceExport = z.infer<typeof AttendanceExport>;
export const AttendanceRange = z.object({ from: CalendarDay, to: CalendarDay, employeeId: z.string().min(1).optional() });
export type AttendanceRange = z.infer<typeof AttendanceRange>;
export interface AttendanceHistoryView { employee: { id: string; name: string } | null; rows: AttendanceRowView[]; totals: { late: number; deductionDays: number; deductions: string } }
/** «Weekly Delay»: every minute after 11:16 per person per day, whatever the reason; `allTime` «التراكمي» (7.14) = every late minute since they started. */
export interface WeeklyDelayView { days: string[]; people: { employeeId: string; name: string; byDay: Record<string, { late: number; label: string }>; total: number; allTime: number }[] }

/** The fingerprint sheet (Excel / CSV from the device): name, date, in, out. */
export const FINGERPRINT_COLUMNS = { name: "الاسم", day: "التاريخ", checkIn: "الدخول", checkOut: "الخروج" } as const;
const Hhmm = z.string().trim().regex(/^\d{1,2}[:.]?\d{2}(:\d{2})?$/, "الوقت بالشكل 11:05");
export const FingerprintRow = z.object({
  name: z.string().trim().min(2, "الاسم ناقص").max(120),
  day: CalendarDay,
  checkIn: Hhmm.optional(), // only a check-out = «نسي البصمة» (7.3)
  checkOut: Hhmm.optional(),
});
export type FingerprintRow = z.infer<typeof FingerprintRow>;
export interface FingerprintDone { imported: number; skipped: number; unmatched: number }

/**
 * HR, 15 Nov · someone who didn't punch on a working day: «حضور» (no deduction, check-in default the work start), «غياب»
 * (the company's absence cost) or «Off» (a day off, no deduction). Deciding again replaces it.
 */
export const DAY_DECISIONS = ["present", "absent", "off"] as const;
export type DayDecision = (typeof DAY_DECISIONS)[number];
export const DecideDay = z.object({ employeeId: z.string().min(1), day: CalendarDay, decision: z.enum(DAY_DECISIONS), checkIn: Hhmm.optional() });
export type DecideDay = z.infer<typeof DecideDay>;

/** «شرايح وأنواع الخصم» (HR, 15 Nov): the company's deduction rules and the penalty types, one HR setting card. */
const Whole = z.number().int();
export const DeductionRulesInput = z.object({
  graceMinutes: Whole, quarterFrom: Whole, halfFrom: Whole, dayFrom: Whole,
  absenceDays: z.number(), excuseHalfFrom: Whole, excuseRefusedFrom: Whole,
});
export const HrSettings = z.object({
  rules: DeductionRulesInput,
  penaltyTypes: z.array(z.string().trim().min(2, "اكتب نوع الجزاء").max(60)).min(1, "لازم نوع جزاء واحد على الأقل").max(30),
});
export type HrSettings = z.infer<typeof HrSettings>;

/** «استكمال الأيام»: HR enters a day the device missed (or corrects one). */
export const AttendanceEntry = z.object({ employeeId: z.string().min(1), day: CalendarDay, checkIn: Hhmm, checkOut: Hhmm.optional() });
export type AttendanceEntry = z.infer<typeof AttendanceEntry>;
export const LinkUnmatched = z.object({ employeeId: z.string().min(1) });

/* ---- 7.5 · 7.6 · leaves ---- */
export const LeaveAsk = z.object({
  type: z.string().trim().min(1).max(40),
  from: CalendarDay, to: CalendarDay,
  reason: z.string().trim().max(300).optional(),
  documentId: z.string().min(1).optional(),
});
export type LeaveAsk = z.infer<typeof LeaveAsk>;
export const LeaveReject = z.object({ reason: z.string().trim().min(2, "اكتب سبب الرفض").max(300) });
export type LeaveStatusKey = "PENDING_TL" | "APPROVED_BY_TL" | "REJECTED" | "CLOSED_BY_HR";
export interface LeaveView {
  id: string; employeeId: string; name: string; type: string; from: string; to: string; days: number; reason: string | null;
  status: LeaveStatusKey; statusLabel: string; rejectReason: string | null; hasDocument: boolean; createdAt: string;
  /** what the person looking can do now */
  canDecide: "tl" | "hr" | "office" | null;
}
export interface LeaveBalance { type: string; total: number; used: number; left: number }
export interface MyLeaves { items: LeaveView[]; balances: LeaveBalance[]; types: { name: string; afterReturn: boolean }[] }
export interface LeaveCalendarView { month: string; byDay: Record<string, { name: string; type: string }[]>; today: { employeeId: string; name: string; type: string; to: string }[] }
export interface LeaveBalancesView { month: string; /** the period the «الفترة دي» column counts (default: the month) */ from: string; to: string; types: string[]; rows: { employeeId: string; name: string; department: string; byType: Record<string, { total: number; used: number; month: number; left: number }> }[] }
export const MonthQuery = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/, "الشهر بالشكل 2026-11").optional() });
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "التاريخ بالشكل 2026-11-15");
/** «أرصدة الإجازات»: filtered by dates (from–to), falling back to a month, then this month */
export const BalancesQuery = MonthQuery.extend({ from: isoDay.optional(), to: isoDay.optional() })
  .refine((q) => !q.from || !q.to || q.from <= q.to, { message: "«من» لازم تكون قبل «لحد»", path: ["to"] });
export type BalancesQuery = z.infer<typeof BalancesQuery>;

/* ---- 7.9 · «التوفير»: the month's deductions HR approves for payroll ---- */
export interface DeductionRowView { employeeId: string; name: string; salary: string; attendanceDays: number; penaltyDays: number; lateMinutes: number; /** 11.6: a closed quarter's KPI reward (+) or deduction (−), already inside `amount` */ kpi: string; amount: string; net: string;
  /** client 2/12: `amount` in its columns, «الخصومات» (absences + penalties) and «التأخيرات»; null on a month approved before the split */
  deductions: string; late: string | null }
export interface DeductionsView {
  month: string; rows: DeductionRowView[]; totals: { salary: string; amount: string; net: string; people: number };
  approved: { by: string; at: string } | null;
}

/* ---- 7.11 · the ideal employee and the team fund (M-05, client sheet 28/10) ---- */
export interface IdealRowView { employeeId: string; name: string; earlyDays: number; lateHours: number; absentDays: number; kpi: number | null; points: number; status: "ideal" | "penalty" | "kpi" | null }
export interface IdealTeamView { name: string; winner: { employeeId: string; name: string } | null; fund: string; rows: IdealRowView[] }
export interface IdealView { month: string; teams: IdealTeamView[] }

/* ---- «الموظف المثالي» by KPIs (HR, 15/11): the quarter's total KPI score, highest first, sales and Team Leaders apart ---- */
export interface IdealKpiRowView { employeeId: string; name: string; /** a salesperson's Team Leader */ team: string | null; score: number | null; rank: number | null; ideal: boolean }
export interface IdealKpiView { quarter: string | null; sales: IdealKpiRowView[]; teamLeaders: IdealKpiRowView[] }

/* ---- 7.7 · penalties · 7.8 · the 1-to-1 ---- */
export const NewPenalty = z.object({
  employeeId: z.string().min(1), day: CalendarDay,
  /** HR, 15 Nov: one of HR's penalty types */
  type: z.string().trim().min(1, "اختار نوع الجزاء").max(60),
  text: z.string().trim().min(2, "اكتب الجزاء").max(300),
  deductionDays: z.number().min(0).max(3).default(0),
});
export type NewPenalty = z.infer<typeof NewPenalty>;
export interface PenaltyView { id: string; employeeId: string; name: string; day: string; type: string | null; text: string; deductionDays: number; deductionAmount: string; status: "pending" | "approved" | "rejected"; by: string; canDecide: boolean }
export interface PenaltiesView { month: string; items: PenaltyView[]; totals: { approved: number; pending: number; deductions: string } }

export const OneQuestions = z.object({ questions: z.array(z.string().trim().min(2).max(200)).min(1).max(20) });
export const NewOneOnOne = z.object({
  heldOn: CalendarDay,
  answers: z.record(z.string(), z.string().max(2000)),
  hrAction: z.string().trim().max(300).optional(),
  hrActionDue: CalendarDay.optional(),
});
export type NewOneOnOne = z.infer<typeof NewOneOnOne>;
export interface OneOnOneView { id: string; heldOn: string; answers: Record<string, string>; hrAction: string | null; hrActionDue: string | null; hrActionDone: boolean; by: string }
export interface OneOnOnesView { questions: string[]; due: boolean; items: OneOnOneView[] }
export interface HrActionsView { items: { id: string; employeeId: string; name: string; action: string; due: string; late: boolean }[] }

/* ---- 7.4 · the Excuse ---- */
export const ExcuseAsk = z.object({ day: CalendarDay, reason: z.string().trim().min(2, "اكتب السبب").max(300) });
export type ExcuseAsk = z.infer<typeof ExcuseAsk>;
export type ExcuseStatus = "pending_tl" | "approved_tl" | "confirmed" | "rejected" | "refused";
export interface ExcuseView {
  id: string; employeeId: string; name: string; day: string; reason: string; number: number; status: ExcuseStatus; statusLabel: string;
  cost: string; rejectReason: string | null; ticket: string | null; canDecide: "tl" | "hr" | "office" | null;
}
