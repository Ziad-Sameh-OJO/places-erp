/**
 * client 2/12 «Nancy Dashboard» (her voice note and sketch): the Office Manager's page is Ahmed Islam's with today's
 * attendance on top and a box per back-office person (their tasks today and what they did in the system today).
 */
import { AUDIT_ACTION_LABEL } from "./permissions.ts";

/**
 * «حضور النهارده»: one mark per person. An approved leave first; then the day's row as HR's sheet / decision wrote it;
 * an Excuse asked for today (not refused) marks the person even before the fingerprint, and wins over «متأخر» (late
 * with an Excuse isn't the same as late). No row yet: «لسه مجاش» on a working day, «Off» on a Friday or a holiday.
 */
export const ATTENDANCE_MARKS = ["present", "late", "excuse", "visit", "outside", "forgot", "leave", "off", "absent", "notYet"] as const;
export type AttendanceMark = (typeof ATTENDANCE_MARKS)[number];

export function attendanceMark(p: { kind: string | null; lateMinutes: number; onLeave: boolean; excuse: boolean; working: boolean }): AttendanceMark {
  if (p.onLeave) return "leave";
  if (p.kind === "ABSENT") return "absent";
  if (p.kind === "DAY_OFF") return "off";
  if (p.kind === "EXCUSE" || p.excuse) return "excuse";
  if (p.kind === "VISIT") return "visit";
  if (p.kind === "OUTSIDE_APPROVED") return "outside";
  if (p.kind === "FORGOT") return "forgot";
  if (p.kind) return p.lateMinutes > 0 ? "late" : "present";
  return p.working ? "notYet" : "off";
}

/**
 * «Team tasks»: the back office — anyone holding a role outside sales and management (Inventory, Resale, Operations,
 * Telesales, Marketing, HR, Accounts, Procurement, a custom role…). Her sketch's names come from the roles, never a list.
 */
const NOT_BACK_OFFICE: readonly string[] = ["admin", "officemgr", "approver", "salesdir", "tl", "sales"];
export const isBackOffice = (roles: readonly string[]): boolean => roles.some((r) => !NOT_BACK_OFFICE.includes(r));

/** «اللوجز»: what was done, in a word (the audit log's own labels first). An action not listed reads «تحديث». */
const VERB: Record<string, string> = {
  ...AUDIT_ACTION_LABEL,
  stage: "تغيير المرحلة", status: "تغيير الحالة", comment: "تعليق", call: "مكالمة", reply: "رد", close: "قفل", approve: "موافقة", reject: "رفض",
  upload: "رفع", done: "خلّص", assign: "تعيين", note: "ملاحظة", publish: "نشر", post: "ترحيل", transfer: "تحويل", collect: "تحصيل", archive: "أرشفة",
  "photos-add": "إضافة صور", "photos-remove": "مسح صور", "media-add": "إضافة ميديا", submit: "تسليم", confirm: "تأكيد",
};
/** …and on what. An entity not listed shows its own (English) name. */
const NOUN: Record<string, string> = {
  Unit: "وحدة", Lead: "ليد", Deal: "صفقة", Contract: "عقد", Task: "مهمة", Ticket: "تذكرة", Client: "عميل", Company: "شركة", Purchase: "مشترى",
  Post: "بوست", Campaign: "كامبين", LeadVisit: "Visit", SheetRow: "صف في Seats", KpiCard: "كارت KPI", AttendanceDay: "حضور", LeaveRequest: "أجازة",
  ExcuseRequest: "Excuse", Penalty: "جزاء", TreasuryMove: "حركة خزنة", JournalEntry: "قيد", Account: "حساب", OfficeAsset: "عهدة", Warning: "إنذار",
  SalesActivity: "Farming / Approach", LeadCall: "مكالمة", LeadActivity: "نشاط على ليد", NotActiveSheet: "Not Active", Employee: "موظف",
};
/** The record's own code or name from what was saved (U-12, TK-40, the lead's name…), when the row has one. */
const refOf = (x: unknown, entity: string): string | null => {
  if (!x || typeof x !== "object" || Array.isArray(x)) return null;
  const o = x as Record<string, unknown>;
  if (entity === "Ticket" && typeof o.number === "number") return `TK-${o.number}`;
  for (const k of ["code", "name", "title", "item"]) {
    const v = o[k];
    if (typeof v === "string" && v.trim()) return v.trim().slice(0, 60);
  }
  return null;
};

export interface AuditLine { verb: string; noun: string; ref: string | null }
/** One line of a person's «اللوجز»: «إضافة وحدة · U-12». The words are pairs in the server catalog (an English reader gets «Add Unit»). */
export const auditLine = (r: { action: string; entity: string; before?: unknown; after?: unknown }): AuditLine => ({
  verb: VERB[r.action] ?? "تحديث", noun: NOUN[r.entity] ?? r.entity, ref: refOf(r.after, r.entity) ?? refOf(r.before, r.entity),
});
/** Not a thing done in the system: signing in, a failed password. */
export const AUDIT_NOT_WORK: readonly string[] = ["login", "locked", "unlock"];
