/**
 * «Seats» (client 29/11): a page on its own, tied to nothing else. «الحسابات» is the accountant's own grid, like an Excel
 * sheet: he adds the columns and rows he wants and types the data; the system calculates nothing.
 */
export const SHEET_COLUMN_TYPES = ["text", "number", "date"] as const;
export type SheetColumnType = (typeof SHEET_COLUMN_TYPES)[number];

/** The page's single files, each kept with its older versions: «الكومباني بروفايل» and the units' «Availability»
 * (client 29/11: «زي الكومباني بروفايل»). The key is the record they hang on; the value their name on the screen. */
export const SHEET_FILES = { company: "Company Profile", availability: "Availability" } as const;
export type SheetFileKey = keyof typeof SHEET_FILES;
