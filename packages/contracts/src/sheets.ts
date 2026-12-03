import { z } from "zod";
import { SEAT_DUE_KINDS, SEAT_PROFIT_ROLES, SEAT_REPEATS, SEAT_STATUSES, SHEET_COLUMN_TYPES, type SeatDueItem, type SeatProfitRole, type SheetCellType, type SheetFixedKey } from "@places/domain";
import { CalendarDay, Id } from "./common.ts";

/** «Seats» (client 29/11): the accountant's free grid, the folders and the Company Profile. */
const columnName = z.string({ required_error: "اكتب اسم العمود" }).trim().min(1, "اكتب اسم العمود").max(60, "اسم العمود طويل");
export const SheetColumnInput = z.object({
  name: columnName,
  type: z.enum(SHEET_COLUMN_TYPES, { errorMap: () => ({ message: "اختار نوع العمود: كلام أو رقم أو تاريخ" }) }),
});
export type SheetColumnInput = z.infer<typeof SheetColumnInput>;
export const SheetColumnRename = z.object({ name: columnName });
export type SheetColumnRename = z.infer<typeof SheetColumnRename>;
/** One step right (-1) or left (1) in the column order. */
export const SheetColumnMove = z.object({ by: z.union([z.literal(-1), z.literal(1)]) });
export type SheetColumnMove = z.infer<typeof SheetColumnMove>;

/** One cell typed in; an empty value clears it. Checked against its column's type with SHEET_CELL. */
export const SheetCellInput = z.object({ columnId: Id, value: z.string().max(1000, "الخانة طويلة") });
export type SheetCellInput = z.infer<typeof SheetCellInput>;
/** What a filled cell may hold, by its column's type: a number is a decimal string, a date a calendar day. */
export const SHEET_CELL: Record<SheetCellType, z.ZodType<string>> = {
  text: z.string().trim().max(500, "الخانة طويلة"),
  number: z.string().trim().regex(/^-?\d{1,15}(\.\d{1,6})?$/, "العمود ده أرقام بس"),
  date: CalendarDay,
  // the fixed «الحالة» (client 2/12): one of the two, nothing else
  choice: z.enum(SEAT_STATUSES, { errorMap: () => ({ message: "الحالة Rented أو Available بس" }) }),
};

/** `fixed`: one of the two columns every row has (client 2/12), null = the accountant's own. */
export interface SheetColumnView {
  id: string; name: string; type: SheetCellType; fixed: SheetFixedKey | null;
  /** a date column's meaning for the Places dashboard (finance, client 2/12); null = not set (alerts as «تاني») */
  due: SheetColumnDue | null;
  /** finance 2/12 «الربحية»: the input this column holds; null = none */
  profitRole: SeatProfitRole | null;
}

/** finance, client 2/12: what a date column means — its kind, the number column with its amount, how often, how early. */
export const SheetColumnDue = z.object({
  kind: z.enum(SEAT_DUE_KINDS, { errorMap: () => ({ message: "اختار نوع الميعاد" }) }),
  amountColumnId: Id.nullable(),
  repeat: z.enum(SEAT_REPEATS, { errorMap: () => ({ message: "اختار بيتكرر إزاي" }) }).nullable(),
  alertDays: z.number({ invalid_type_error: "نبّه قبلها بكام يوم؟" }).int("نبّه قبلها بكام يوم؟").min(0, "نبّه قبلها بكام يوم؟").max(365, "أقصى حاجة 365 يوم").nullable(),
});
export type SheetColumnDue = z.infer<typeof SheetColumnDue>;
/** The settings, or null to clear them. */
export const SheetColumnDueInput = z.object({ due: SheetColumnDue.nullable() });
export type SheetColumnDueInput = z.infer<typeof SheetColumnDueInput>;
/** One line of «مواعيد Seats». */
export type SeatDueView = SeatDueItem;

/** finance 2/12 «دوره في الربحية»: the input a column holds, or null to clear it. */
export const SheetColumnRoleInput = z.object({ role: z.enum(SEAT_PROFIT_ROLES, { errorMap: () => ({ message: "اختار دور العمود في الربحية" }) }).nullable() });
export type SheetColumnRoleInput = z.infer<typeof SheetColumnRoleInput>;
/** «الربحية»'s period: a month (2026-12), a quarter (2026-Q4) or a year (2026); none = this month. */
export const SeatProfitQuery = z.object({ period: z.string().regex(/^\d{4}(-(0[1-9]|1[0-2])|-Q[1-4])?$/, "اختار شهر أو ربع أو سنة").optional() });
export type SeatProfitQuery = z.infer<typeof SeatProfitQuery>;
/** Money as decimal strings. */
export interface SeatProfitSums { gross: string; net: string }
export interface SeatProfitLine extends SeatProfitSums {
  rowId: string; label: string;
  /** what's missing (labels), instead of the numbers */
  missing: string[];
  /** months until the fit-out is back; null = no fit-out or not within the contract */
  payback: number | null;
}
export interface SeatProfitView {
  period: string;
  rows: SeatProfitLine[];
  total: SeatProfitSums;
  /** the buildings together this month, this quarter, this year (Cairo) */
  now: { month: SeatProfitSums; quarter: SeatProfitSums; year: SeatProfitSums };
}
export interface SheetRowView { id: string; cells: Record<string, string> }
export interface SheetGrid { columns: SheetColumnView[]; rows: SheetRowView[] }

export const FolderInput = z.object({ name: z.string({ required_error: "اكتب اسم الفولدر" }).trim().min(1, "اكتب اسم الفولدر").max(80, "اسم الفولدر طويل") });
export type FolderInput = z.infer<typeof FolderInput>;
export const SheetFileIds = z.object({ fileIds: z.array(Id).min(1, "ارفع ملف الأول").max(20) });
export type SheetFileIds = z.infer<typeof SheetFileIds>;
export const SheetFileId = z.object({ fileId: Id });
export type SheetFileId = z.infer<typeof SheetFileId>;

export interface SheetFolderView { id: string; name: string; files: number }
export interface SheetFileView { id: string; name: string; mime: string; size: number; by: string; at: string }
/** The Company Profile: its newest version, and how many came before it (kept, not shown). */
export interface SheetProfileView { label: string; current: SheetFileView | null; previous: number }
