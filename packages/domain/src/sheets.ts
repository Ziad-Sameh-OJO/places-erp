/**
 * «Seats» (client 29/11): a page on its own, tied to nothing else. «الحسابات» is the accountant's own grid, like an Excel
 * sheet: he adds the columns and rows he wants and types the data; the system calculates nothing.
 */
export const SHEET_COLUMN_TYPES = ["text", "number", "date"] as const;
export type SheetColumnType = (typeof SHEET_COLUMN_TYPES)[number];
/** A cell's type: the accountant's own column types, plus «choice», which only the fixed «الحالة» has. */
export type SheetCellType = SheetColumnType | "choice";

/**
 * client 2/12: two columns every row has, first in the grid, that can't be deleted, renamed or retyped (their cells are
 * typed like any other): the seat's space in m², and whether it's Rented or Available. The migration creates them.
 */
export const SEAT_STATUSES = ["Rented", "Available"] as const;
export type SeatStatus = (typeof SEAT_STATUSES)[number];
/** finance 2/12 «الربحية»: then the building's fit-out and its other expenses, one-time totals (seats-profit.ts). In this order on the grid. */
export const SHEET_FIXED_KEYS = ["space", "status", "fitout", "expenses"] as const;
export type SheetFixedKey = (typeof SHEET_FIXED_KEYS)[number];

/**
 * client 2/12 «Seats» on the owners' dashboard: every row's space added up, and split by its status; a row with no
 * status counts in the total only. Spaces are typed decimals; the sums keep 2 decimals (no float noise).
 */
export function seatTotals(rows: readonly { space?: string | undefined; status?: string | undefined }[]) {
  const t = { total: 0, available: 0, rented: 0 };
  for (const r of rows) {
    const m = Number(r.space);
    if (!r.space || !Number.isFinite(m)) continue;
    t.total += m;
    if (r.status === "Available") t.available += m;
    if (r.status === "Rented") t.rented += m;
  }
  const r2 = (n: number) => Math.round(n * 100) / 100;
  return { total: r2(t.total), available: r2(t.available), rented: r2(t.rented) };
}

/** The page's single files, each kept with its older versions: «الكومباني بروفايل» and the units' «Availability»
 * (client 29/11: «زي الكومباني بروفايل»). The key is the record they hang on; the value their name on the screen. */
export const SHEET_FILES = { company: "Company Profile", availability: "Availability" } as const;
export type SheetFileKey = keyof typeof SHEET_FILES;
