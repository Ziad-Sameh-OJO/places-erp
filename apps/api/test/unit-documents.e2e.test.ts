/**
 * 2.8 · the unit's PDF and slide (M-03 2.2 · 15 · 19) against the real API: made by the system, Manar confirms before the
 * unit reaches the sales, and any edit sends it back to her. Chromium renders them (no file storage needed).
 * 2.23 · the client's 16:9 template (new pdf.pptx, client 10/12): the PDF = cover · specs · building · one inside photo a
 * page · thank you, the slide = specs + the inside photos; each also as PowerPoint. The photo test needs file storage.
 * Manar = inventory (approve), Randa = resale (edit, no approve), Mohamed Mohsen = sales, Basant = HR (no inventory).
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";
import { prisma } from "@places/db";
import { API, call, session } from "./helpers.ts";

const up = await fetch(process.env.S3_ENDPOINT ?? "http://localhost:9000").then(() => true, () => false);
const skip = !up && !process.env.CI ? "file storage isn't running (pnpm files:local or pnpm infra:up)" : false;

const stamp = String(Date.now());
const P = `E2E ${stamp} PDF`;
let manar: string, randa: string, sales: string, hr: string, agentId: string, unitId: string, code: string, mohsenUser: string;

before(async () => {
  [manar, randa, sales, hr] = await Promise.all(["manarahmed@places-egy.com", "randa.mohamed@places-egy.com", "mohamed.mohsen@places-egy.com", "hr.manager@places-egy.com"].map((e) => session(e)));
  const mohsen = await prisma.employee.findFirstOrThrow({ where: { user: { email: "mohamed.mohsen@places-egy.com" } } });
  [agentId, mohsenUser] = [mohsen.id, mohsen.userId];
});
after(async () => {
  await prisma.auditLog.deleteMany({ where: { entity: "Unit", entityId: unitId } });
  await prisma.unit.deleteMany({ where: { project: { startsWith: P } } });
  await prisma.notification.deleteMany({ where: { text: { contains: P } } });
  await prisma.$disconnect();
});

/** U-101 from the demo: 95 m at 1,100 a month in Mivida. */
const body = (extra: object = {}) => ({
  type: "Rent", project: `${P} Mivida`, area: "التجمع الخامس", space: 95, condition: "متشطب", floor: "2", building: "B4", parking: 1,
  agentId, ownerName: "أ. سمير", ownerPhone: "01000000101", pricePerSqm: "1100", ...extra,
});
const doc = (cookie: string, kind: "pdf" | "slide" | "pdf/pptx" | "slide/pptx") => fetch(`${API}/inventory/units/${unitId}/${kind}`, { headers: { cookie } });
const bytes = async (r: Response) => Buffer.from(await r.arrayBuffer());
/** a PDF's pages: Chromium writes one «/Type /Page» object each */
const pages = (b: Buffer) => b.toString("latin1").match(/\/Type\s*\/Page\b(?!s)/g)?.length ?? 0;
/** a .pptx (a ZIP): its entries by name, read from the central directory and inflated */
function pptx(b: Buffer): Map<string, string> {
  const end = b.length - 22;
  assert.equal(b.readUInt32LE(end), 0x06054b50, "a ZIP");
  let at = b.readUInt32LE(end + 16);
  const out = new Map<string, string>();
  for (let i = b.readUInt16LE(end + 10); i > 0; i--) {
    const len = b.readUInt16LE(at + 28), size = b.readUInt32LE(at + 20), local = b.readUInt32LE(at + 42), name = b.toString("utf8", at + 46, at + 46 + len);
    const start = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28), data = b.subarray(start, start + size);
    out.set(name, (b.readUInt16LE(at + 10) === 8 ? inflateRawSync(data) : data).toString("utf8"));
    at += 46 + len + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
  }
  return out;
}
const slides = (z: Map<string, string>) => [...z.keys()].filter((k) => /^ppt\/slides\/slide\d+\.xml$/.test(k)).length;
const confirm = (cookie: string) => call(`/inventory/units/${unitId}/pdf/confirm`, { method: "POST", cookie });
const salesSee = async () => (await call(`/inventory/units/${unitId}`, { cookie: sales })).status === 200;

test("a new unit's PDF and slide are made by the system; a draft is for the inventory team only", async () => {
  const r = await call("/inventory/units", { method: "POST", cookie: manar, body: body() });
  assert.equal(r.status, 201);
  ({ id: unitId, code } = r.body as { id: string; code: string });
  // no photos: cover · specs · thank you, 16:9, under the client's file name
  const pdf = await doc(manar, "pdf");
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get("content-type"), "application/pdf");
  const deck = await bytes(pdf);
  assert.ok(deck.toString("latin1").startsWith("%PDF-"));
  assert.match(deck.toString("latin1"), /\/MediaBox \[0 0 960 540\]/, "16:9");
  assert.equal(pages(deck), 3);
  assert.equal(decodeURIComponent(pdf.headers.get("content-disposition") ?? ""), `inline; filename*=UTF-8''(${code}) ${P} Mivida 95M.pdf`);
  const slide = await doc(randa, "slide");
  assert.equal(slide.status, 200);
  assert.equal(pages(await bytes(slide)), 1, "the specs (no inside photos yet)");
  assert.match(decodeURIComponent(slide.headers.get("content-disposition") ?? ""), new RegExp(`${code} slide\\.pdf`));
  // the PowerPoint of each: a .pptx with as many slides, the two tables, no commission or owner
  const pp = await doc(manar, "pdf/pptx");
  assert.equal(pp.status, 200);
  assert.equal(pp.headers.get("content-type"), "application/vnd.openxmlformats-officedocument.presentationml.presentation");
  assert.match(decodeURIComponent(pp.headers.get("content-disposition") ?? ""), /^attachment; .*Mivida 95M\.pptx$/);
  const z = pptx(await bytes(pp));
  assert.equal(slides(z), 3);
  assert.match(z.get("ppt/slides/slide1.xml") ?? "", /Office Space For Leasing.*Mivida \| 95 Sqm/s);
  assert.match(z.get("ppt/slides/slide2.xml") ?? "", /Space Specifications.*Payment Term/s);
  assert.match(z.get("ppt/slides/slide2.xml") ?? "", /Gross Area.*95 Sqm.*Rent Rate\/ Sqm.*EGP 1,100/s);
  assert.doesNotMatch([...z.values()].join(""), /Commission|أ\. سمير|01000000101/);
  assert.equal(slides(pptx(await bytes(await doc(randa, "slide/pptx")))), 1);
  // Q15: not for sales before the confirm
  assert.equal((await doc(sales, "pdf")).status, 404);
  assert.equal(await salesSee(), false);
  assert.equal((await doc(sales, "pdf/pptx")).status, 404);
  assert.equal((await doc(hr, "pdf")).status, 403);
  assert.equal((await doc(hr, "slide/pptx")).status, 403);
});

test("only Manar confirms (approve): Randa and sales 403; then sales see it and are told", async () => {
  assert.equal((await confirm(randa)).status, 403);
  assert.equal((await confirm(sales)).status, 403);
  assert.equal((await confirm(manar)).status, 204);
  assert.equal((await confirm(manar)).status, 400, "confirmed once");
  assert.equal(await salesSee(), true);
  assert.equal((await doc(sales, "pdf")).status, 200);
  const told = await prisma.notification.findFirst({ where: { userId: mohsenUser, text: { contains: code } } });
  assert.match(told?.text ?? "", /اتنشرت · جاهزة للسيلز والحملات/);
  const audit = await prisma.auditLog.findFirst({ where: { entity: "Unit", entityId: unitId, action: "pdf-confirm" } });
  assert.deepEqual(audit?.after, { pdfStatus: "confirmed" });
});

test("Q19: any edit makes the PDF again and hides the unit from sales until Manar confirms again", async () => {
  const r = await call(`/inventory/units/${unitId}`, { method: "PUT", cookie: randa, body: body({ pricePerSqm: "1200" }) });
  assert.equal(r.status, 200);
  assert.equal((r.body as { pdfStatus: string }).pdfStatus, "draft");
  assert.equal(await salesSee(), false);
  assert.equal((await confirm(manar)).status, 204);
  assert.equal(await salesSee(), true);
  // saving with nothing changed doesn't
  assert.equal(((await call(`/inventory/units/${unitId}`, { method: "PUT", cookie: manar, body: body({ pricePerSqm: "1200" }) })).body as { pdfStatus: string }).pdfStatus, "confirmed");
  assert.equal((await call("/inventory/units/nope/pdf/confirm", { method: "POST", cookie: manar })).status, 404);
});

test("2.25 · the PDF tab's preview: the cover and the specs page, drawn from the unit as it is now", async () => {
  const preview = async (cookie: string) => call(`/inventory/units/${unitId}/pdf/preview`, { cookie });
  const r = await preview(randa);
  assert.equal(r.status, 200);
  const [cover, specs, ...rest] = (r.body as { pages: string[] }).pages;
  assert.equal(rest.length, 0);
  assert.match(cover ?? "", /Office Space For Leasing.*Mivida \| 95 Sqm/s);
  assert.match(specs ?? "", new RegExp(`${code}.*Rent Rate/ Sqm.*EGP 1,200`, "s"));
  // an edit shows at once
  assert.equal((await call(`/inventory/units/${unitId}`, { method: "PUT", cookie: manar, body: body({ pricePerSqm: "1300" }) })).status, 200);
  assert.match(((await preview(manar)).body as { pages: string[] }).pages[1] ?? "", /EGP 1,300/);
  assert.equal((await preview(sales)).status, 404, "a draft again: not for sales (Q15)");
  assert.equal((await preview(hr)).status, 403);
  assert.equal((await confirm(manar)).status, 204);
  assert.equal((await preview(sales)).status, 200);
});

test("2.23 · a unit with 4 photos: the PDF has 7 pages (building + 3 inside), the slide 4 (specs + 3 inside), the same in PowerPoint", { skip }, async () => {
  // the smallest valid PNG (1×1)
  const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  const ids: string[] = [];
  for (let i = 0; i < 4; i++) {
    const t = await call("/files/uploads", { method: "POST", cookie: manar, body: { name: `p${i}.png`, mime: "image/png", size: PNG.length } });
    assert.equal(t.status, 201, JSON.stringify(t.body));
    assert.equal((await fetch(t.body.url, { method: "PUT", headers: t.body.headers, body: PNG })).status, 200);
    assert.equal((await call(`/files/${t.body.id}/complete`, { method: "POST", cookie: manar })).status, 200);
    ids.push(t.body.id);
  }
  const added = await call(`/inventory/units/${unitId}/photos`, { method: "POST", cookie: manar, body: { fileIds: ids } });
  assert.ok(added.status < 300, JSON.stringify(added.body));
  try {
    // cover · specs · building · 3 inside · thank you; the slide: specs · 3 inside
    assert.equal(pages(await bytes(await doc(manar, "pdf"))), 7);
    assert.equal(pages(await bytes(await doc(manar, "slide"))), 4);
    const z = pptx(await bytes(await doc(manar, "pdf/pptx")));
    assert.equal(slides(z), 7);
    assert.equal(slides(pptx(await bytes(await doc(manar, "slide/pptx")))), 4);
  } finally {
    await prisma.unitPhoto.deleteMany({ where: { unitId } });
    await prisma.file.deleteMany({ where: { id: { in: ids } } });
  }
});

test("client 11/12: Manar takes rows out of one unit's file or every unit's; the Location only when asked; Operation date", async () => {
  const text = async (path: "pdf/pptx" | "slide/pptx", q = "") =>
    [...pptx(await bytes(await fetch(`${API}/inventory/units/${unitId}/${path}${q}`, { headers: { cookie: manar } }))).values()].join("");
  const put = (cookie: string, path: string, hidden: string[]) => call(path, { method: "PUT", cookie, body: { hidden } });
  const rows = `/inventory/units/${unitId}/pdf/rows`;
  // the template's «Operation date», and the Location as a «Click Here» link unless «?location=0»
  assert.equal((await call(`/inventory/units/${unitId}`, { method: "PUT", cookie: manar, body: body({ pricePerSqm: "1300", operationDate: "Ready to move", location: "30.03, 31.47" }) })).status, 200);
  const all = await text("pdf/pptx");
  assert.match(all, /Operation date.*Ready to move/s);
  assert.match(all, /Click Here/);
  assert.doesNotMatch(await text("pdf/pptx", "?location=0"), /Click Here|maps\.google/);
  assert.doesNotMatch(await text("slide/pptx", "?location=0"), /Click Here/);
  // one unit: only Manar (approve); a row that isn't on the spec page, or the building, is refused
  assert.equal((await put(randa, rows, ["parking"])).status, 403);
  assert.equal((await put(sales, rows, ["parking"])).status, 403);
  assert.equal((await put(manar, rows, ["commission"])).status, 400);
  assert.equal((await put(manar, rows, ["project"])).status, 400);
  assert.equal((await put(manar, rows, ["parking", "parking"])).status, 200);
  assert.deepEqual(((await call(`/inventory/units/${unitId}`, { cookie: manar })).body as { pdfHidden: string[] }).pdfHidden, ["parking"]);
  assert.doesNotMatch(await text("pdf/pptx"), /Parking slots/);
  assert.match(await text("pdf/pptx"), /Upfront rent|Rent Rate/);
  assert.ok(await prisma.auditLog.findFirst({ where: { entity: "Unit", entityId: unitId, action: "pdf-rows" } }));
  // every unit: Manar's too; the grace period (no other test reads it) leaves this unit's file
  assert.equal((await put(randa, "/inventory/pdf-rows", ["grace"])).status, 403);
  assert.equal((await call("/inventory/pdf-rows", { cookie: sales })).status, 403);
  const before = (await call("/inventory/pdf-rows", { cookie: manar })).body as { hidden: string[] };
  try {
    assert.equal((await put(manar, rows, [])).status, 200);
    assert.equal((await call(`/inventory/units/${unitId}`, { method: "PUT", cookie: manar, body: body({ pricePerSqm: "1300", grace: "2 Months" }) })).status, 200);
    assert.match(await text("pdf/pptx"), /Grace period.*2 Months/s);
    assert.equal((await put(manar, "/inventory/pdf-rows", [...before.hidden, "grace"])).status, 200);
    assert.doesNotMatch(await text("pdf/pptx"), /Grace period/);
    assert.match(await text("pdf/pptx"), /Parking slots/, "back in the unit's own file");
  } finally {
    await put(manar, "/inventory/pdf-rows", before.hidden);
    await prisma.auditLog.deleteMany({ where: { entity: "Setting", entityId: "unitPdfHiddenRows", userId: { not: "" }, at: { gte: new Date(Number(stamp)) } } });
  }
});
