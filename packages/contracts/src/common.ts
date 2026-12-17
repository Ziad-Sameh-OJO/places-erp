import { z } from "zod";
import { normalizePhone } from "@places/domain";

/** Money on the wire is a decimal string in EGP ("12500.50") — never a float. */
// up to 12 digits before the point: every money column is Decimal(14,2), and more would be a database error (500)
export const Money = z.string().regex(/^-?\d{1,12}(\.\d{1,2})?$/, "المبلغ بالجنيه، ولحد قرشين بعد العلامة");
/** Egyptian mobile numbers, normalised to 11 digits. */
/**
 * Client 17/12 «يكتب اي رقم براحته»: a lead's mobile as typed — any length, any symbol (a number from abroad, an
 * extension). A plain number is cleaned as everywhere (domain normalizePhone: «+20 100 …» → 0100…) so the duplicate
 * check still finds it; anything else is kept as written.
 */
export const LeadPhone = z.string().trim().min(1, "اكتب الرقم").max(40, "الرقم طويل · 40 حرف بالكتير").transform((s) => normalizePhone(s) ?? s.replace(/\s+/g, " "));
export const EgyptianMobile = z.string().transform((s) => s.replace(/\D/g, "")).pipe(z.string().regex(/^01[0-25]\d{8}$/, "رقم موبايل مصري"));
export const Id = z.string().min(1).max(40);
/** A calendar day "YYYY-MM-DD" that exists: 2026-13-45 and 2026-02-30 are refused (the round trip must give it back). */
export const CalendarDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "التاريخ لازم يبقى YYYY-MM-DD").refine((d) => {
  const t = new Date(`${d}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d;
}, "تاريخ مش موجود");

export const Page = z.object({ page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25) });
export type Page = z.infer<typeof Page>;
/** 0.15: a paginated list sorted by one of its columns in the API (across every page); no `dir` = ascending. */
export const SortDir = z.enum(["asc", "desc"]);
export type SortDir = z.infer<typeof SortDir>;
export interface Paged<T> { items: T[]; total: number; page: number; pageSize: number }

/** Excel/CSV import: what the screen shows before «تأكيد» (lines are sheet lines, the header is line 1). */
export interface ImportError { line: number; column: string; message: string }
/** `duplicates`: rows we already have (13.1), skipped, not errors. */
export interface ImportPreview<T> { total: number; valid: number; errors: ImportError[]; sample: T[]; duplicates?: number }
/** 13.1's report: added, duplicates and rows with errors (skipped). */
export interface ImportDone { imported: number; duplicates?: number; skipped?: number }
