/**
 * Money is always an integer number of piasters (1 EGP = 100 piasters). Never floats for money:
 * 0.1 + 0.2 !== 0.3, and commission splits must add back up to the exact amount collected.
 */
export type Piasters = number;

/**
 * The wire's decimal string (`Money`, "1100.5") to piasters (110050) without going through a float, and back.
 * Decimal(14,2) values from the database arrive the same way (`.toFixed(2)`).
 */
export function fromDecimal(s: string): Piasters {
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(s.trim());
  if (!m) throw new RangeError(`not a decimal amount: ${s}`);
  const p = Number(m[2]) * 100 + Number((m[3] ?? "").padEnd(2, "0"));
  return m[1] && p ? -p : p;
}

export function toDecimal(p: Piasters): string {
  if (!Number.isInteger(p)) throw new RangeError("toDecimal: whole piasters only");
  const a = Math.abs(p);
  return `${p < 0 ? "-" : ""}${Math.trunc(a / 100)}.${String(a % 100).padStart(2, "0")}`;
}

export const egp = (pounds: number): Piasters => Math.round(pounds * 100);
export const toPounds = (p: Piasters): number => p / 100;

/**
 * Split `total` into `parts` integer shares that always sum back to `total`.
 * The remainder goes one piaster at a time to the first shares (largest-remainder method),
 * so 100.00 split 3 ways is 33.34 + 33.33 + 33.33 — never 99.99.
 */
export function allocate(total: Piasters, parts: number): Piasters[] {
  if (!Number.isInteger(total)) throw new RangeError("allocate: total must be whole piasters");
  if (!Number.isInteger(parts) || parts <= 0) throw new RangeError("allocate: parts must be a positive integer");
  const base = Math.trunc(total / parts);
  const remainder = total - base * parts;
  return Array.from({ length: parts }, (_, i) => base + (i < Math.abs(remainder) ? Math.sign(remainder) : 0));
}

/** A percentage of an amount, rounded half-up to the piaster. `percent` is e.g. 30 for 30%. */
export const percentOf = (amount: Piasters, percent: number): Piasters => Math.round((amount * percent) / 100);

/** An amount in a message: Arabic words but 0-9 digits («2,750.50 ج.م.»), like every number on the screens. */
export const formatEGP = (p: Piasters): string =>
  new Intl.NumberFormat("ar-EG-u-nu-latn", { style: "currency", currency: "EGP", maximumFractionDigits: 2 }).format(toPounds(p));
/** The same for dollars (in cents, «2,750.50 US$»): a dollar contract's money stays in USD (client 29/11). */
export const formatUSD = (cents: Piasters): string =>
  new Intl.NumberFormat("ar-EG-u-nu-latn", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(toPounds(cents));
