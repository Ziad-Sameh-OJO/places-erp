/**
 * «Seats» (client 29/11): a page on its own, tied to nothing else. «الحسابات» is the accountant's own grid, like an Excel
 * sheet: he adds the columns and rows he wants and types the data; the system calculates nothing.
 */
export const SHEET_COLUMN_TYPES = ["text", "number", "date"] as const;
export type SheetColumnType = (typeof SHEET_COLUMN_TYPES)[number];

/** The «الكومباني بروفايل» file's name on the screen until the client gives its exact one (client 29/11). */
export const COMPANY_PROFILE_LABEL = "Company Profile";
