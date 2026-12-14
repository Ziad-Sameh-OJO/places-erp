import { esc, layout } from "../../core/documents/documents.service";
import { pdfEnglish } from "@places/domain";
import type { ClientListUnit } from "../inventory/inventory.service";

/** client 14/12 «أي PDF يطلع فقط باللغة الإنجليزية»: the whole file is English, left to right */
const egp = (decimal: string) => `EGP <span class="num">${Number(decimal.split(".")[0]).toLocaleString("en-US")}</span>`;
const day = (d: Date) => d.toLocaleDateString("en-GB", { timeZone: "Africa/Cairo", dateStyle: "long" });

/**
 * The client's «List of options» (2.13, M-01 6.1 · M-03 6.1), as the demo's PDF: Places, the client and the day, then
 * each unit's project, code, area, floor, space, finishing and price (a Rent's price is a month's rent).
 */
export function unitListHtml(client: string, units: ClientListUnit[], now: Date, hidden: ReadonlySet<string> = new Set(), by?: string): string {
  // M-09: a unit field hidden from the person who sends the list isn't on it (its value is already blank)
  const shown = (k: string, part: string) => (hidden.has(k) ? [] : [part]);
  const rows = units.map((u) => `<tr>
    <td><b>${esc(pdfEnglish(u.project) || u.code)}</b><br><small>${[
      ...shown("area", esc(pdfEnglish(u.area))), ...shown("floor", `Floor ${esc(pdfEnglish(u.floor) || "—")}`),
      ...shown("space", `<span class="num">${u.space}</span> Sqm${u.splitOf ? ` (part of <span class="num">${u.splitOf}</span> Sqm)` : ""}`),
      ...shown("condition", esc(pdfEnglish(u.condition))), ...shown("parking", `Parking <span class="num">${u.parking}</span>`)].join(" · ")}</small></td>
    <td>${u.totalPrice ? egp(u.totalPrice) : "—"}${u.totalPrice && u.type === "Rent" ? " / month" : ""}</td>
  </tr>`).join("");
  return layout(`List of options · ${pdfEnglish(client)}`, `
    <style>body { direction: ltr; text-align: left; } small { color: #808080; } .head { border-bottom: 2px solid #111111; padding-bottom: 8pt; margin-bottom: 8pt; } td:last-child { white-space: nowrap; } .by { margin-top: 16pt; font-size: 8pt; color: #808080; }</style>
    <div class="head"><h1>Places · List of options</h1><div>For ${esc(pdfEnglish(client))} · ${esc(day(now))}</div></div>
    <table><thead><tr><th>Unit</th><th>Price</th></tr></thead><tbody>${rows}</tbody></table>
    ${by ? `<p class="by">Downloaded by ${esc(pdfEnglish(by))}</p>` : ""}`); // client 14/12: who downloaded it, small at the end
}

/** The comment on the lead (M-03 6.1: «تم ارسال الوحدات التالية … المساحة و البروجكت لكل مساحة حددها»), the demo's words. */
export const unitListLine = (units: ClientListUnit[], hidden: ReadonlySet<string> = new Set()): string =>
  // Nancy 14/12: the project and its space, never the sheet's code
  `تم إرسال الوحدات التالية للعميل (PDF): ${units.map((u) => `${u.project || u.code}${hidden.has("space") ? "" : ` · ${u.space} م${u.splitOf ? ` من ${u.splitOf} م` : ""}`}`).join("، ")}`;
