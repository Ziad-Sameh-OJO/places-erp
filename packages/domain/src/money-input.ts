/**
 * Client 2/12 (Ahmed Ashraf): every money field shows thousands separators while typing («1,100,000»), but the form
 * and the API keep the plain decimal string («1100000.50»). Pure text handling: no floats, so no rounding.
 */

/** Typed text → the plain decimal string: Arabic-Indic / Persian digits become 0-9, «٫» a dot, anything else is dropped; at most 2 decimals. */
export function parseMoneyInput(typed: string): string {
  const latin = typed.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0)).replace(/٫/g, ".");
  const clean = latin.replace(/[^\d.]/g, "");
  const dot = clean.indexOf(".");
  return dot < 0 ? clean : `${clean.slice(0, dot)}.${clean.slice(dot + 1).replace(/\./g, "").slice(0, 2)}`;
}

/** The plain decimal string grouped for display: «1100000.5» → «1,100,000.5» (a trailing dot stays while typing). */
export function groupMoney(raw: string): string {
  const [int = "", frac] = raw.split(".");
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return frac === undefined ? grouped : `${grouped}.${frac}`;
}

/** Where the caret goes in the grouped text so that `kept` digits / dots stay before it (the commas don't count). */
export function moneyCaret(grouped: string, kept: number): number {
  let seen = 0;
  for (let i = 0; i < grouped.length; i++) {
    if (seen === kept) return i;
    if (grouped[i] !== ",") seen++;
  }
  return grouped.length;
}
