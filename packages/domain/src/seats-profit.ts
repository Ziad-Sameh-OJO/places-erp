/**
 * «Seats · الربحية» (finance, client 2/12): each building's profit from its own row, nothing from outside. Per month:
 * the client's rent − the landlord's rent = gross profit; minus the month's share of the fit-out («التشطيب») and of
 * the other expenses («مصاريف تانية»), each one-time amount spread evenly over the client's contract = net profit.
 * Both rents rise by their own % on each anniversary of their own contract start (compounding); a month uses the
 * rate it falls in. The accountant tells the sheet which column holds each input («دوره في الربحية»).
 */
import { type Piasters, allocate, fromDecimal, percentOf } from "./money.ts";

export const SEAT_PROFIT_ROLES = ["landlordRent", "clientRent", "landlordIncrease", "clientIncrease", "clientMonths", "landlordStart", "clientStart", "clientEnd"] as const;
export type SeatProfitRole = (typeof SEAT_PROFIT_ROLES)[number];
/** The column type each role reads. */
export const SEAT_PROFIT_ROLE_TYPE: Record<SeatProfitRole, "number" | "date"> = {
  landlordRent: "number", clientRent: "number", landlordIncrease: "number", clientIncrease: "number", clientMonths: "number",
  landlordStart: "date", clientStart: "date", clientEnd: "date",
};
export const SEAT_PROFIT_ROLE_LABELS: Record<SeatProfitRole, string> = {
  landlordRent: "إيجار المالك الشهري", clientRent: "إيجار العميل الشهري",
  landlordIncrease: "نسبة الزيادة السنوية للمالك %", clientIncrease: "نسبة الزيادة السنوية للعميل %",
  clientMonths: "مدة عقد العميل بالشهور",
  landlordStart: "بداية عقد المالك", clientStart: "بداية عقد العميل", clientEnd: "نهاية عقد العميل",
};

export interface SeatProfitColumn { id: string; type: string; fixed: string | null; profitRole?: SeatProfitRole | null }
export interface SeatProfitRow {
  rowId: string;
  /** what's missing for a number, by its label («ناقص: …»); empty = computed */
  missing: string[];
  gross: Piasters;
  net: Piasters;
  /** months from the client's start until the gross profit covers the fit-out; null = no fit-out, or not within the contract */
  payback: number | null;
}

/** "YYYY-MM" → a month count, and back. */
const mIndex = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;
const mOf = (i: number) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
const money = (s: string | undefined): Piasters | null => (s && Number.isFinite(Number(s)) ? fromDecimal(Number(s).toFixed(2)) : null);

/** The months of a period: "2026-12" → itself, "2026-Q4" → Oct–Dec, "2026" → Jan–Dec. */
export function periodMonths(period: string): string[] {
  const q = /^(\d{4})-Q([1-4])$/.exec(period);
  if (q) return [0, 1, 2].map((k) => mOf(Number(q[1]) * 12 + (Number(q[2]) - 1) * 3 + k));
  if (/^\d{4}$/.test(period)) return Array.from({ length: 12 }, (_, k) => mOf(Number(period) * 12 + k));
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) return [period];
  throw new RangeError(`not a period: ${period}`);
}

/** Whole months from a start day to an end day, the end day included (1/1/2026 → 31/12/2030 = 60). At least 1. */
export function contractMonths(start: string, end: string): number {
  const next = new Date(Date.parse(`${end}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const n = mIndex(next) - mIndex(start) + (Number(next.slice(8, 10)) >= Number(start.slice(8, 10)) ? 0 : -1);
  return Math.max(1, n);
}

/** The rent in a month: the base raised by `pct` once per full year since the start month (compounding, to the piaster). */
function rentIn(base: Piasters, pct: number, startMonth: number, month: number): Piasters {
  let r = base;
  for (let y = 0; y < Math.floor((month - startMonth) / 12); y++) r += percentOf(r, pct);
  return r;
}

/**
 * Each row's gross and net profit over `months` ("YYYY-MM"). The landlord's rent counts from his start (or the client's
 * when unset); the client's rent and the two shares only inside the client's contract.
 */
export function seatsProfit(columns: readonly SeatProfitColumn[], rows: readonly { id: string; cells: Record<string, string> }[], months: readonly string[]): SeatProfitRow[] {
  const col = (role: SeatProfitRole) => columns.find((c) => c.profitRole === role)?.id;
  const fixed = (key: string) => columns.find((c) => c.fixed === key)?.id;
  const ids = Object.fromEntries(SEAT_PROFIT_ROLES.map((r) => [r, col(r)])) as Record<SeatProfitRole, string | undefined>;
  return rows.map((row) => {
    const cell = (id: string | undefined) => (id ? row.cells[id]?.trim() || undefined : undefined);
    const landlord = money(cell(ids.landlordRent)), client = money(cell(ids.clientRent));
    const lPct = Number(cell(ids.landlordIncrease) ?? 0), cPct = Number(cell(ids.clientIncrease) ?? 0);
    const cStart = cell(ids.clientStart), cEnd = cell(ids.clientEnd), cMonths = Number(cell(ids.clientMonths) ?? 0);
    const lStart = cell(ids.landlordStart) ?? cStart;
    const missing: SeatProfitRole[] = [];
    if (landlord == null) missing.push("landlordRent");
    if (client == null) missing.push("clientRent");
    if (!cStart) missing.push("clientStart");
    if (!cEnd && !(Number.isInteger(cMonths) && cMonths > 0)) missing.push("clientEnd");
    if (lPct && !cell(ids.landlordStart)) missing.push("landlordStart");
    if (missing.length || landlord == null || client == null || !cStart || !lStart) {
      return { rowId: row.id, missing: missing.map((r) => SEAT_PROFIT_ROLE_LABELS[r]), gross: 0, net: 0, payback: null };
    }
    const n = cEnd ? contractMonths(cStart, cEnd) : cMonths;
    const c0 = mIndex(cStart), l0 = mIndex(lStart);
    const fitout = money(cell(fixed("fitout"))) ?? 0, other = money(cell(fixed("expenses"))) ?? 0;
    const fitShare = allocate(fitout, n), otherShare = allocate(other, n);
    const grossIn = (m: number) => (m >= c0 && m < c0 + n ? rentIn(client, cPct, c0, m) : 0) - (m >= l0 ? rentIn(landlord, lPct, l0, m) : 0);
    let gross = 0, net = 0;
    for (const month of months) {
      const m = mIndex(month), g = grossIn(m), i = m - c0;
      gross += g;
      net += g - (i >= 0 && i < n ? fitShare[i]! + otherShare[i]! : 0);
    }
    let payback: number | null = null;
    for (let i = 0, sum = 0; fitout > 0 && i < n; i++) if ((sum += grossIn(c0 + i)) >= fitout) { payback = i + 1; break; }
    return { rowId: row.id, missing: [], gross, net, payback };
  });
}
