import type { UnitDetail } from "@places/contracts";
import { UNIT_SHEET, locationUrl, pdfEnglish } from "@places/domain";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import PptxGenJS from "pptxgenjs";
import { esc, layout } from "../../core/documents/documents.service";

/**
 * 2.23 · the unit's PDF and the List of options in the client's template (client 10/12: «new pdf.pptx» for a unit,
 * «Final_List_v2.pptx» for a list): white cover with the PLACES logo, a grey «OPTION» divider beside the building, the
 * inside photos edge to edge under the logo's watermark, the spec page as two tables («Space Specifications» ·
 * «Payment Term»), and a thank-you page with the contacts. The same pages draw the 16:9 PDF (Chromium) and the
 * PowerPoint (pptxgenjs).
 */

/** A photo inlined as a data URL (FilesService.dataUrl): a PDF never fetches anything. */
export type Photo = string;
/** a spec row; `link` = the value is a URL, shown «Click Here» (the unit's Location) */
type Row = [label: string, value: string, link?: true];
type Page =
  | { k: "cover"; title: string; sub?: string; logo?: Photo }
  | { k: "divider"; num: number; place: string; photo: Photo | null }
  | { k: "photo"; photo: Photo; mark: boolean }
  | { k: "spec"; big: string; label: string; space: Row[]; payment: Row[] }
  | { k: "thanks"; by?: string }; // client 14/12: a List of options names who downloaded it, small at the bottom

// the template's colours (its theme: tx1 · bg2 · accent1) and its pictures, copied to the build by nest-cli.json
const INK = "1F2228", PANEL = "C9CCD1", RED = "C00000", ROW = "F3F4F8", FONT = "Calibri";
const ASSETS = ["places-logo", "places-logo-white", "whatsapp", "linkedin", "facebook", "instagram"] as const;
let assets: Record<(typeof ASSETS)[number], string> | undefined;
const asset = (k: (typeof ASSETS)[number]) => (assets ??= Object.fromEntries(ASSETS.map((a) =>
  [a, `data:image/png;base64,${readFileSync(join(__dirname, "brochure", `${a}.png`)).toString("base64")}`])) as Record<(typeof ASSETS)[number], string>)[k];
const CONTACTS = { phone: "+20 106 3618217", mail: "info@places-eg.com", web: "www.places-egy.com" };
const SOCIAL: readonly [(typeof ASSETS)[number], string][] = [
  ["whatsapp", "https://wa.me/message/ZFZSZKUCBFF6H1"], ["linkedin", "https://www.linkedin.com/company/places-egy/"],
  ["facebook", "https://www.facebook.com/share/14wBbSTUZjU/"], ["instagram", "https://www.instagram.com/places.egy"],
];
/** the logo's watermark over a photo (the white one and the dark one, as in the template) and over the spec page (the faint dark one) */
const MARKS: readonly (readonly [logo: "places-logo" | "places-logo-white", x: number, y: number, w: number, h: number, opacity: number])[] =
  [["places-logo-white", 27.5, 40.4, 45, 19.2, 0.3], ["places-logo", 16, 42, 62.1, 26.4, 0.09]];
const SPEC_MARK = [27.5, 40.4, 45, 19.2, 0.09] as const;

/** client 14/12 «أي PDF يطلع فقط باللغة الإنجليزية»: every value the file prints goes through pdfEnglish */
const en = pdfEnglish;
const dash = (v: unknown) => (v == null || v === "" || v === 0 ? "—" : String(v));
const n = (v: number) => v.toLocaleString("en-US");
const egp = (v: string | null | undefined) => (v && Number(v) ? `EGP ${Number(v).toLocaleString("en-US", { maximumFractionDigits: 2 })}` : "—");
/** «20 Sqm Up TO 690 Sqm» for a unit that splits (2.21) */
const areaText = (u: UnitDetail) => (!u.space ? "—" : u.divisible && u.minSplit ? `${n(u.minSplit)} Sqm Up TO ${n(u.space)} Sqm` : `${n(u.space)} Sqm`);
const two = (i: number) => String(i).padStart(2, "0");
/** «OPTION A», «OPTION B»… (the list holds 20 at most) */
const letter = (i: number) => (i <= 26 ? String.fromCharCode(64 + i) : String(i));

/** One value of the spec tables (domain UNIT_SHEET); «—» when it's empty. */
function value(u: UnitDetail, key: string): string {
  const d = u.details;
  switch (key) {
    case "space": return areaText(u);
    case "condition": return dash(en(u.condition));
    case "pricePerSqm": return egp(u.pricePerSqm);
    case "total": return egp(u.totalPrice);
    // a free text on the sheet: a plain number is a price, anything else goes as written
    case "maintenance": return u.maintenance && Number(u.maintenance) ? egp(u.maintenance) : dash(u.maintenance);
    case "monthly": return egp(u.income?.monthlyRent);
    case "annual": return egp(u.income?.annualRent);
    case "yield": return u.income?.yieldPct != null ? `${u.income.yieldPct.toFixed(1)}%` : "—";
    case "escalationPct": return d.escalationPct != null ? `${d.escalationPct}%` : "—";
    default: { const v = key in d ? d[key] : (u as unknown as Record<string, unknown>)[key]; return dash(typeof v === "string" ? en(v) : v); }
  }
}
/**
 * The two tables; the Location row only with a location and when it's asked for (client 10/12: not every client gets
 * it); `hide` = the rows Manar took out, of this unit or of every unit (client 11/12).
 */
function tables(u: UnitDetail, location: boolean, hide: ReadonlySet<string>): { space: Row[]; payment: Row[] } {
  const loc = location ? locationUrl(u.location) : "";
  // an empty row stays out (the template has no «—»), the building and the area always show
  const row = ([k, label]: readonly [string, string]): Row[] => {
    if (hide.has(k) && k !== "project") return [];
    if (k === "location") return loc ? [[label, loc, true]] : [];
    const v = value(u, k);
    return v === "—" && k !== "project" && k !== "space" ? [] : [[label, v]];
  };
  return { space: UNIT_SHEET[u.type].space.flatMap(row), payment: UNIT_SHEET[u.type].payment.flatMap(row) };
}
const forWhat = (u: UnitDetail) => (u.type === "Rent" ? "For Leasing" : "For Sale");
const headline = (u: UnitDetail) => (u.type === "Income" ? "Income Property For Sale" : `Office Space ${forWhat(u)}`);

/**
 * A unit's own file. «pdf» = cover · specs · building · the inside photos · thank you (new pdf.pptx); «slide» = the
 * specs and the inside photos only.
 */
function pages(u: UnitDetail, photos: Photo[], kind: "pdf" | "slide", location = true, hide: ReadonlySet<string> = new Set()): Page[] {
  const [front, ...inside] = photos;
  const spec: Page = { k: "spec", big: u.code, label: en(u.project).toUpperCase(), ...tables(u, location, hide) };
  const insides = inside.map((photo): Page => ({ k: "photo", photo, mark: true }));
  if (kind === "slide") return [spec, ...insides];
  return [
    { k: "cover", title: headline(u), sub: `${en(u.project)} | ${areaText(u)}` },
    spec,
    ...(front ? [{ k: "photo", photo: front, mark: false } as Page] : []),
    ...insides,
    { k: "thanks" },
  ];
}

/**
 * M-03 6.1 «list of options» (Final_List_v2.pptx): the list's cover (the client company's logo, or its name), then for
 * each unit in the order picked (client, 15 Nov) its divider «01 · OPTION A · Building | Area» beside the building, its
 * inside photos (the full list only) and its spec page; thank you once at the end.
 */
export interface ListUnit { u: UnitDetail; photos: Photo[]; hide?: ReadonlySet<string> }
function listPages(units: readonly ListUnit[], kind: "pdf" | "slide", client?: string, logo?: Photo, location = false, by?: string): Page[] {
  const types = new Set(units.map(({ u }) => forWhat(u)));
  const title = types.size === 1 ? `List of Options ${[...types][0]}` : "List of Options";
  return [
    { k: "cover", title, ...(logo ? { logo } : client ? { sub: `Prepared for ${en(client)}` } : {}) },
    ...units.flatMap(({ u, photos, hide = new Set() }, i): Page[] => {
      const [front = null, ...inside] = photos;
      return [
        // client 14/12: the area (the unit's location) only when «Show the location» is ticked, and in English
        { k: "divider", num: i + 1, place: location && u.area ? `${en(u.project)} | ${en(u.area)}` : en(u.project), photo: front },
        ...(kind === "pdf" ? inside.map((photo): Page => ({ k: "photo", photo, mark: true })) : []),
        { k: "spec", big: two(i + 1), label: `OPTION ${letter(i + 1)}`, ...tables(u, location, hide) },
      ];
    }),
    { k: "thanks", ...(by ? { by: en(by) } : {}) },
  ];
}
export const listName = (n: number, client?: string) => (client ? `List of options - ${en(client)}` : `List of options (${n} ${n === 1 ? "unit" : "units"})`);

/** The client's file name: «(P1901) Gate Way El Rehab 20M Up TO 690M»; the slide «P1901 slide». */
export const deckName = (u: UnitDetail, kind: "pdf" | "slide") => (kind === "pdf" ? `(${u.code}) ${en(u.project)} ${areaText(u).replace(/ Sqm/g, "M")}` : `${u.code} slide`);

/* ---------- the PDF (Chromium, 1280 × 720 pages: 1pt of the template = 4/3 px) ---------- */
const pt = (v: number) => `${(v * 4) / 3}px`;
const CSS = `@page{size:1280px 720px;margin:0}
  .b-pg{position:relative;width:1280px;height:720px;overflow:hidden;background:#fff;font-family:Calibri,Carlito,Arial,'IBM Plex Sans Arabic',sans-serif;color:#${INK};direction:ltr;text-align:left;line-height:1.15}
  .b-pg+.b-pg{break-before:page}
  .b-pg>*{position:absolute;margin:0}
  .b-pg img.fill{object-fit:cover}.b-pg img.fit{object-fit:contain;object-position:left center}
  .b-cover-t{font-size:${pt(48)};font-weight:700}.b-cover-s{font-size:${pt(32)};font-weight:700}
  .b-line{border-top:1.5px solid #d9d9d9}
  .b-red{color:#${RED};font-size:${pt(16)};font-weight:700;white-space:nowrap}
  .b-panel{background:#${PANEL}}.b-empty{background:#f0f1f5}
  .b-num{font-size:${pt(80)};font-style:italic;text-align:center}.b-opt{font-size:${pt(32)};font-weight:700;letter-spacing:${pt(8)};text-align:center}
  .b-place{font-size:${pt(26)};font-weight:700;color:#${RED};text-align:center}
  .b-big{font-size:${pt(48)};font-style:italic;white-space:nowrap}.b-lab{font-size:${pt(14)};font-weight:700;font-style:italic;letter-spacing:${pt(6)};white-space:nowrap}
  .b-h{font-size:${pt(26)};font-weight:700;color:#${RED}}
  .b-tbl{border-collapse:collapse;table-layout:fixed;font-size:${pt(14)};font-weight:700}
  .b-tbl td{border:2px solid #fff;padding:0 ${pt(7)};overflow:hidden;white-space:nowrap;text-overflow:ellipsis}.b-tbl tr:nth-child(odd) td{background:#${ROW}}
  .b-tbl a{color:#${RED}}
  .b-thx{font-size:${pt(32)};font-weight:700}.b-ct{font-size:${pt(16)}}.b-vl{border-left:1.5px solid #d9d9d9}.b-by{font-size:${pt(9)};color:#808080;text-align:right}`;

const at = (x: number, y: number, w: number, h: number) => `left:${x}%;top:${y}%;width:${w}%;height:${h}%`;
const img = (src: string, cls: string, [x, y, w, h]: readonly number[], opacity = 1) => `<img class="${cls}" src="${esc(src)}" alt="" style="${at(x!, y!, w!, h!)}${opacity < 1 ? `;opacity:${opacity}` : ""}">`;
const txt = (cls: string, text: string, [x, y, w, h]: readonly number[], extra = "") => `<div class="${cls}" style="${at(x!, y!, w!, h!)}${extra}">${esc(text)}</div>`;
// a table that fills its frame (65.1% of the page) with as many rows as it has
const table = (rows: Row[], [x, y, w, h]: readonly number[], col: number) => `<table class="b-tbl" style="${at(x!, y!, w!, 0).replace(/height:0%/, "")}">
  <colgroup><col style="width:${col}%"><col></colgroup>${rows.map(([l, v, link]) => `<tr style="height:${Math.min(8.14, h! / Math.max(rows.length, 1)) * 7.2}px"><td>${esc(l)}</td><td>${link ? `<a href="${esc(v)}">Click Here</a>` : esc(v)}</td></tr>`).join("")}</table>`;

function pageHtml(p: Page): string {
  const L = asset("places-logo");
  switch (p.k) {
    case "cover": return [
      img(L, "fit", p.sub || p.logo ? [4.7, 7.5, 17.6, 7.5] : [4.7, 11.8, 17.6, 7.5]),
      txt("b-cover-t", p.title, [5.2, 41.1, 75, 12]),
      p.logo ? img(p.logo, "fit", [5.2, 57, 25, 14]) : p.sub ? txt("b-cover-s", p.sub, [5.2, 56, 80, 8.5]) : "",
      `<div class="b-line" style="${at(5.2, 81.3, 45, 0)}"></div>`,
      `<div class="b-red" style="${at(5.3, 86, 60, 5.3)};display:flex;gap:${pt(18)}"><span>${esc(CONTACTS.web)}</span><span>${esc(CONTACTS.phone)}</span><span>${esc(CONTACTS.mail)}</span></div>`,
    ].join("");
    case "divider": return [
      `<div class="b-panel" style="${at(0, 0, 38.2, 100)}"></div>`,
      p.photo ? img(p.photo, "fill", [38.2, 0, 61.8, 100]) : `<div class="b-empty" style="${at(38.2, 0, 61.8, 100)}"></div>`,
      txt("b-num", two(p.num), [1.9, 30.6, 34.4, 21.9], ";display:flex;align-items:center;justify-content:center"),
      txt("b-opt", `OPTION ${letter(p.num)}`, [1.9, 54.7, 34.4, 9.3]),
      txt("b-place", p.place, [1.9, 66, 34.4, 8.7]),
    ].join("");
    case "photo": return [img(p.photo, "fill", [0, 0, 100, 100]), ...(p.mark ? MARKS.map(([a, x, y, w, h, o]) => img(asset(a), "fit", [x, y, w, h], o)) : [])].join("");
    case "spec": {
      const wide = p.big.length > 3;
      return [
        `<div class="b-panel" style="${at(0, 0, 100, 15.5)}"></div>`,
        txt("b-big", p.big, [4.5, 2, wide ? 20 : 9, 11.3], ";display:flex;align-items:center"),
        txt("b-lab", p.label, [wide ? 25 : 14.6, 8.3, 60, 5.3]),
        txt("b-h", "Space Specifications", [5, 18, 43.5, 6.7]), txt("b-h", "Payment Term", [52, 18, 43.5, 6.7]),
        table(p.space, [4.6, 26.5, 44, 65.1], 48.2), table(p.payment, [51.3, 26.5, 46.5, 65.1], 48.4),
        img(L, "fit", SPEC_MARK.slice(0, 4), SPEC_MARK[4]),
      ].join("");
    }
    case "thanks": return [
      img(L, "fit", [11.2, 45.9, 26.2, 11.2]),
      `<div class="b-vl" style="${at(41.9, 34.3, 0, 34.7)}"></div>`,
      txt("b-thx", "Thank you", [45, 34.3, 43.8, 9.3]),
      txt("b-ct", CONTACTS.phone, [45, 45.9, 43.8, 5.5]), txt("b-ct", CONTACTS.mail, [45, 51.8, 43.8, 5.5]), txt("b-ct", CONTACTS.web, [45, 57.6, 43.8, 5.5]),
      ...SOCIAL.map(([k, href], i) => `<a href="${esc(href)}" style="${at(45 + 4.5 * i, 63.3, 3.4, 6)}"><img src="${esc(asset(k))}" alt="" style="width:100%;height:100%"></a>`),
      ...(p.by ? [txt("b-by", `Downloaded by ${p.by}`, [55, 93, 42, 4])] : []),
    ].join("");
  }
}
const section = (p: Page) => `<section class="b-pg">${pageHtml(p)}</section>`;
const deckHtml = (name: string, P: Page[]) => layout(name, `<style>${CSS}</style>${P.map(section).join("")}`);
/** The deck as HTML for DocumentsService.pdf(…, { slide: true }). */
export const unitDeckHtml = (u: UnitDetail, photos: Photo[], kind: "pdf" | "slide", location = true, hide?: ReadonlySet<string>) => deckHtml(deckName(u, kind), pages(u, photos, kind, location, hide));
export const listDeckHtml = (units: readonly ListUnit[], kind: "pdf" | "slide", client?: string, logo?: Photo, location = false, by?: string) => deckHtml(listName(units.length, client), listPages(units, kind, client, logo, location, by));
/** 2.25 · the small preview in the unit's PDF tab: the PDF's cover and spec page, each a page of its own. */
export const unitPreviewPages = (u: UnitDetail, photos: Photo[], hide?: ReadonlySet<string>) =>
  pages(u, photos.slice(0, 1), "pdf", true, hide).slice(0, 2).map((p) => `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0}${CSS}</style></head><body>${section(p)}</body></html>`);

/* ---------- PowerPoint (13.333 × 7.5 in) ---------- */

/** A PNG's or JPEG's pixel size: PowerPoint crops a photo to its box only knowing it. Null = stretched into the box. */
function pixels(src: Photo): { w: number; h: number } | null {
  const b = Buffer.from(src.slice(src.indexOf(",") + 1), "base64");
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  // walk the JPEG's segments to its frame header (SOF0…SOF15, not DHT / JPG / DAC)
  for (let i = 2; i + 9 < b.length && b[i] === 0xff; i += 2 + b.readUInt16BE(i + 2)) {
    const m = b[i + 1]!;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
  }
  return null;
}

/** The same pages as a .pptx (the demo's unitDeckPptx, server-side). */
export const unitDeckPptx = (u: UnitDetail, photos: Photo[], kind: "pdf" | "slide", location = true, hide?: ReadonlySet<string>) => deckPptx(deckName(u, kind), pages(u, photos, kind, location, hide));
export const listDeckPptx = (units: readonly ListUnit[], kind: "pdf" | "slide", client?: string, logo?: Photo, location = false, by?: string) => deckPptx(listName(units.length, client), listPages(units, kind, client, logo, location, by));

async function deckPptx(name: string, P: Page[]): Promise<Buffer> {
  const X = (v: number) => (v * 13.333) / 100, Y = (v: number) => (v * 7.5) / 100;
  const ppt = new PptxGenJS();
  ppt.layout = "LAYOUT_WIDE";
  ppt.title = name;
  type Slide = ReturnType<typeof ppt.addSlide>;
  const text = (s: Slide, t: string, [x, y, w, h]: readonly number[], o: PptxGenJS.TextPropsOptions) =>
    s.addText(t, { x: X(x!), y: Y(y!), w: X(w!), h: Y(h!), fontFace: FONT, color: INK, margin: 0, valign: "middle", ...o });
  /** a photo cropped to fill its box («cover»): pptxgenjs crops from the w / h it's given, so they carry the photo's own proportions */
  const fill = (s: Slide, src: Photo, [x, y, w, h]: readonly number[]) => {
    const px = pixels(src);
    s.addImage({ data: src, x: X(x!), y: Y(y!), w: X(w!), h: px ? (X(w!) * px.h) / px.w : Y(h!), sizing: { type: "cover", w: X(w!), h: Y(h!) } });
  };
  /** a picture inside its box, its own proportions, from the box's left */
  const fit = (s: Slide, src: Photo, [x, y, w, h]: readonly number[], o: PptxGenJS.ImageProps = {}) => {
    const px = pixels(src), r = px ? Math.min(X(w!) / px.w, Y(h!) / px.h) : 0;
    s.addImage({ data: src, x: X(x!), y: Y(y!) + (px ? (Y(h!) - px.h * r) / 2 : 0), w: px ? px.w * r : X(w!), h: px ? px.h * r : Y(h!), ...o });
  };
  const L = asset("places-logo");
  for (const p of P) {
    const s = ppt.addSlide();
    s.background = { color: "FFFFFF" };
    switch (p.k) {
      case "cover":
        fit(s, L, p.sub || p.logo ? [4.7, 7.5, 17.6, 7.5] : [4.7, 11.8, 17.6, 7.5]);
        text(s, p.title, [5.2, 41.1, 75, 12], { fontSize: 48, bold: true });
        if (p.logo) fit(s, p.logo, [5.2, 57, 25, 14]);
        else if (p.sub) text(s, p.sub, [5.2, 56, 80, 8.5], { fontSize: 32, bold: true });
        s.addShape("line", { x: X(5.2), y: Y(81.3), w: X(45), h: 0, line: { color: "D9D9D9", width: 1.5 } });
        for (const [t, x, y] of [[CONTACTS.web, 5.3, 86], [CONTACTS.phone, 21.9, 86.2], [CONTACTS.mail, 35.7, 86.2]] as const) text(s, t, [x, y, 16.5, 5.3], { fontSize: 16, bold: true, color: RED });
        break;
      case "divider":
        s.addShape("rect", { x: 0, y: 0, w: X(38.2), h: Y(100), fill: { color: PANEL }, line: { color: PANEL } });
        if (p.photo) fill(s, p.photo, [38.2, 0, 61.8, 100]);
        else s.addShape("rect", { x: X(38.2), y: 0, w: X(61.8), h: Y(100), fill: { color: "F0F1F5" }, line: { color: "F0F1F5" } });
        text(s, two(p.num), [1.9, 30.6, 34.4, 21.9], { fontSize: 80, italic: true, align: "center" });
        text(s, `OPTION ${letter(p.num)}`, [1.9, 54.7, 34.4, 9.3], { fontSize: 32, bold: true, align: "center", charSpacing: 8 });
        text(s, p.place, [1.9, 66, 34.4, 8.7], { fontSize: 26, bold: true, align: "center", color: RED });
        break;
      case "photo":
        fill(s, p.photo, [0, 0, 100, 100]);
        if (p.mark) for (const [a, x, y, w, h, o] of MARKS) fit(s, asset(a), [x, y, w, h], { transparency: Math.round((1 - o) * 100) });
        break;
      case "spec": {
        const wide = p.big.length > 3;
        s.addShape("rect", { x: 0, y: 0, w: X(100), h: Y(15.5), fill: { color: PANEL }, line: { color: PANEL } });
        text(s, p.big, [4.5, 2, wide ? 20 : 9, 11.3], { fontSize: 48, italic: true });
        text(s, p.label, [wide ? 25 : 14.6, 8.3, 60, 5.3], { fontSize: 14, bold: true, italic: true, charSpacing: 6 });
        text(s, "Space Specifications", [5, 18, 43.5, 6.7], { fontSize: 26, bold: true, color: RED });
        text(s, "Payment Term", [52, 18, 43.5, 6.7], { fontSize: 26, bold: true, color: RED });
        for (const [rows, x, w, col] of [[p.space, 4.6, 44, 0.482], [p.payment, 51.3, 46.5, 0.484]] as const) {
          if (!rows.length) continue;
          s.addTable(rows.map(([l, v, link], i) => [l, v].map((t, c) => ({ text: link && c === 1 ? "Click Here" : t, options: {
            ...(link && c === 1 ? { hyperlink: { url: v }, color: RED } : {}), fill: { color: i % 2 ? "FFFFFF" : ROW },
          } }))), { x: X(x), y: Y(26.5), w: X(w), colW: [X(w) * col, X(w) * (1 - col)], rowH: Math.min(0.61, Y(65.1) / rows.length),
            fontFace: FONT, fontSize: 14, bold: true, color: INK, valign: "middle", border: { type: "solid", pt: 1.5, color: "FFFFFF" }, margin: [0, 0.1, 0, 0.1] });
        }
        fit(s, L, SPEC_MARK.slice(0, 4), { transparency: Math.round((1 - SPEC_MARK[4]) * 100) });
        break;
      }
      case "thanks":
        fit(s, L, [11.2, 45.9, 26.2, 11.2]);
        s.addShape("line", { x: X(41.9), y: Y(34.3), w: 0, h: Y(34.7), line: { color: "D9D9D9", width: 1.5 } });
        text(s, "Thank you", [45, 34.3, 43.8, 9.3], { fontSize: 32, bold: true });
        for (const [t, y] of [[CONTACTS.phone, 45.9], [CONTACTS.mail, 51.8], [CONTACTS.web, 57.6]] as const) text(s, t, [45, y, 43.8, 5.5], { fontSize: 16 });
        SOCIAL.forEach(([k, url], i) => s.addImage({ data: asset(k), x: X(45 + 4.5 * i), y: Y(63.3), w: X(3.4), h: Y(6), hyperlink: { url } }));
        if (p.by) text(s, `Downloaded by ${p.by}`, [55, 93, 42, 4], { fontSize: 9, color: "808080", align: "right" });
        break;
    }
  }
  return (await ppt.write({ outputType: "nodebuffer" })) as Buffer;
}
