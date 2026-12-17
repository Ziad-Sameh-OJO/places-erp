/**
 * «Seats» (client 29/11) against the real API, database and file storage. Each part has its own module in the matrix:
 * the accountant keeps «الحسابات» but can't open the folders; marketing (Rahma) puts up a new Company Profile and opens
 * nothing else; a salesperson sees and downloads the profile but can't replace it; the Office Manager keeps the
 * folders, which take PDF, Word and images only.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import type { AhmedDashboard, SheetGrid, SheetFileView, SheetFolderView, SheetProfileView } from "@places/contracts";
import { seatTotals } from "@places/domain";
import { API, call, cleanup, mark, session } from "./helpers.ts";

const S3 = process.env.S3_ENDPOINT ?? "http://localhost:9000";
const up = await fetch(S3, { method: "HEAD" }).then(() => true, () => false);
const noStorage = !up && !process.env.CI ? "file storage isn't running (pnpm files:local or pnpm infra:up)" : false;

const stamp = String(Date.now());
const NAME = `E2E شيت ${stamp}`;
mark(NAME);
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const PDF = Buffer.from("%PDF-1.4\n%%EOF\n");
const WORD = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0, 0, 0, 0, 0]);
let accountant: string, marketing: string, sales: string, office: string;
const columnIds: string[] = [], rowIds: string[] = [], folderIds: string[] = [];

async function upload(cookie: string, name: string, mime: string, body: Buffer, purpose?: string) {
  const t = await call("/files/uploads", { method: "POST", cookie, body: { name: `${NAME} ${name}`, mime, size: body.length, ...(purpose ? { purpose } : {}) } });
  if (t.status !== 201) return t;
  await fetch(t.body.url, { method: "PUT", headers: t.body.headers, body });
  return call(`/files/${t.body.id}/complete`, { method: "POST", cookie });
}

before(async () => {
  [accountant, marketing, sales, office] = await Promise.all(["ahmed.ashraf@places-egy.com", "rahma.hassan@places-egy.com", "ahmed.ali@places-egy.com", "nancy.eslam@places-egy.com"].map((e) => session(e)));
});
cleanup(async () => {
  const files = await prisma.file.findMany({ where: { name: { startsWith: NAME } }, select: { id: true } });
  const ids = [...columnIds, ...rowIds, ...folderIds, ...files.map((f) => f.id), "company", "export"];
  await prisma.auditLog.deleteMany({ where: { entityId: { in: ids }, module: { startsWith: "sheets_" }, at: { gte: new Date(Number(stamp) - 5_000) } } });
  await prisma.file.deleteMany({ where: { id: { in: files.map((f) => f.id) } } });
  await prisma.sheetRow.deleteMany({ where: { id: { in: rowIds } } });
  await prisma.sheetColumn.deleteMany({ where: { id: { in: columnIds } } });
  await prisma.sheetFolder.deleteMany({ where: { id: { in: folderIds } } });
});
after(() => prisma.$disconnect());

test("«الحسابات»: the accountant builds his own grid — columns of his choosing, rows, cells checked by the column's type", async () => {
  const col = async (name: string, type: string) => {
    const r = await call("/sheets/accounts/columns", { method: "POST", cookie: accountant, body: { name: `${NAME} ${name}`, type } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    columnIds.push(r.body.id);
    return r.body.id as string;
  };
  const building = await col("المبنى", "text"), rent = await col("تكلفة الإيجار الشهري", "number"), due = await col("تاريخ السداد", "date");
  assert.equal((await call("/sheets/accounts/columns", { method: "POST", cookie: accountant, body: { name: NAME, type: "formula" } })).status, 400);

  const row = await call("/sheets/accounts/rows", { method: "POST", cookie: accountant });
  assert.equal(row.status, 201);
  rowIds.push(row.body.id);
  const cell = (columnId: string, value: string) => call(`/sheets/accounts/rows/${row.body.id}`, { method: "PATCH", cookie: accountant, body: { columnId, value } });
  assert.equal((await cell(building, "برج النيل")).status, 200);
  assert.equal((await cell(rent, "25000.50")).status, 200);
  assert.equal((await cell(due, "2026-12-05")).status, 200);
  assert.equal((await cell(rent, "خمسة")).status, 400);
  assert.equal((await cell(due, "2026-02-30")).status, 400);
  assert.deepEqual((await cell(building, "")).body.cells, { [rent]: "25000.50", [due]: "2026-12-05" }); // empty clears

  assert.equal((await call(`/sheets/accounts/columns/${due}`, { method: "PATCH", cookie: accountant, body: { name: `${NAME} يوم الدفع` } })).status, 200);
  const moved = (await call(`/sheets/accounts/columns/${due}/move`, { method: "POST", cookie: accountant, body: { by: -1 } })).body as SheetGrid;
  const order = moved.columns.map((c) => c.id).filter((id) => columnIds.includes(id));
  assert.deepEqual(order, [building, due, rent]);

  const xlsx = await fetch(`${API}/sheets/accounts/export`, { headers: { cookie: accountant } });
  assert.equal(xlsx.status, 200);
  assert.match(xlsx.headers.get("content-type") ?? "", /spreadsheetml/);

  const audit = await prisma.auditLog.findFirst({ where: { module: "sheets_accounts", entityId: row.body.id, action: "update" }, orderBy: { at: "desc" } });
  assert.deepEqual(audit?.after, { cells: { [rent]: "25000.50", [due]: "2026-12-05" } });

  assert.equal((await call(`/sheets/accounts/rows/${row.body.id}`, { method: "DELETE", cookie: accountant })).status, 204);
  assert.equal((await call(`/sheets/accounts/columns/${building}`, { method: "DELETE", cookie: accountant })).status, 204);
  const grid = (await call("/sheets/accounts", { cookie: accountant })).body as SheetGrid;
  assert.equal(grid.rows.some((r) => r.id === row.body.id), false);
  assert.equal(grid.columns.some((c) => c.id === building), false);
});

test("client 2/12 · «المساحة (م²)», «الحالة» (and «التشطيب», «مصاريف تانية») are on every grid, first, and stay: no delete, rename or move; the status is Rented or Available", async () => {
  const grid = (await call("/sheets/accounts", { cookie: accountant })).body as SheetGrid;
  // finance 2/12 «الربحية»: then «التشطيب» and «مصاريف تانية»
  assert.deepEqual(grid.columns.slice(0, 4).map((c) => [c.fixed, c.type]), [["space", "number"], ["status", "choice"], ["fitout", "number"], ["expenses", "number"]]);
  assert.equal(grid.columns.slice(4).every((c) => c.fixed === null), true);
  const [space, status] = grid.columns as [SheetGrid["columns"][number], SheetGrid["columns"][number]];
  for (const c of grid.columns.slice(0, 4)) {
    assert.equal((await call(`/sheets/accounts/columns/${c.id}`, { method: "DELETE", cookie: accountant })).status, 409);
    assert.equal((await call(`/sheets/accounts/columns/${c.id}`, { method: "PATCH", cookie: accountant, body: { name: `${NAME} x` } })).status, 409);
    assert.equal((await call(`/sheets/accounts/columns/${c.id}/move`, { method: "POST", cookie: accountant, body: { by: 1 } })).status, 409);
  }
  // the accountant's first own column can't step in front of them either. Other files add and remove their own columns
  // on this grid while this runs: when the one we read is gone already (404), read the grid again.
  for (let tries = 0; tries < 5; tries++) {
    const first = ((await call("/sheets/accounts", { cookie: accountant })).body as SheetGrid).columns[4];
    if (!first) break;
    const moved = await call(`/sheets/accounts/columns/${first.id}/move`, { method: "POST", cookie: accountant, body: { by: -1 } });
    if (moved.status === 404) continue;
    assert.equal(moved.status, 409);
    break;
  }
  assert.equal(await prisma.sheetColumn.count({ where: { fixed: { in: ["space", "status", "fitout", "expenses"] } } }), 4);

  const row = await call("/sheets/accounts/rows", { method: "POST", cookie: accountant });
  rowIds.push(row.body.id);
  const cell = (columnId: string, value: string) => call(`/sheets/accounts/rows/${row.body.id}`, { method: "PATCH", cookie: accountant, body: { columnId, value } });
  assert.equal((await cell(status.id, "Sold")).status, 400);
  assert.equal((await cell(status.id, "rented")).status, 400);
  assert.equal((await cell(space.id, "كبيرة")).status, 400);
  assert.equal((await cell(space.id, "37.5")).status, 200);
  assert.deepEqual((await cell(status.id, "Available")).body.cells, { [space.id]: "37.5", [status.id]: "Available" });

  // quick edits on one row at once: each waits for the other (the row's cells are one JSON), so none is lost
  const fitout = grid.columns[2]!;
  const other = await call("/sheets/accounts/rows", { method: "POST", cookie: accountant });
  rowIds.push(other.body.id);
  const at = (columnId: string, value: string) => call(`/sheets/accounts/rows/${other.body.id}`, { method: "PATCH", cookie: accountant, body: { columnId, value } });
  const saved = await Promise.all([at(space.id, "50"), at(status.id, "Rented"), at(fitout.id, "1200")]);
  assert.deepEqual(saved.map((r) => r.status), [200, 200, 200]);
  assert.deepEqual((await prisma.sheetRow.findUniqueOrThrow({ where: { id: other.body.id } })).cells, { [space.id]: "50", [status.id]: "Rented", [fitout.id]: "1200" });
});

test("client 2/12 · the owners' dashboard «Seats»: all the rows' m², then Available and Rented (no status = in the total only)", async () => {
  const ahmed = await session("ahmed.eslam@places-egy.com");
  const seats = async () => ((await call("/dashboard/ahmed", { cookie: ahmed })).body as AhmedDashboard).strip.company.seats!;
  const grid = async () => {
    const g = (await call("/sheets/accounts", { cookie: accountant })).body as SheetGrid;
    const [sp, st] = [g.columns.find((c) => c.fixed === "space")!.id, g.columns.find((c) => c.fixed === "status")!.id];
    return seatTotals(g.rows.map((r) => ({ space: r.cells[sp], status: r.cells[st] })));
  };
  // other test files don't touch the Seats grid, but this one's earlier rows may still be there: compare against the grid itself
  const add = async (space: string, status?: string) => {
    const g = (await call("/sheets/accounts", { cookie: accountant })).body as SheetGrid;
    const r = await call("/sheets/accounts/rows", { method: "POST", cookie: accountant });
    rowIds.push(r.body.id);
    const set = (fixed: string, value: string) => call(`/sheets/accounts/rows/${r.body.id}`, { method: "PATCH", cookie: accountant, body: { columnId: g.columns.find((c) => c.fixed === fixed)!.id, value } });
    await set("space", space);
    if (status) await set("status", status);
  };
  const before = await seats();
  assert.deepEqual(before, await grid());
  await add("100", "Rented");
  await add("20.25", "Available");
  await add("5"); // no status yet
  const after = await seats();
  assert.deepEqual(after, await grid());
  assert.deepEqual([after.total - before.total, after.available - before.available, after.rented - before.rented].map((n) => Math.round(n * 100) / 100), [125.25, 20.25, 100]);
});

test("each part is its own: the accountant can't open the folders, marketing and sales can't open the accounts or the folders", async () => {
  assert.equal((await call("/sheets/folders", { cookie: accountant })).status, 403);
  assert.equal((await call("/sheets/folders", { method: "POST", cookie: accountant, body: { name: NAME } })).status, 403);
  for (const who of [marketing, sales]) {
    assert.equal((await call("/sheets/accounts", { cookie: who })).status, 403);
    assert.equal((await call("/sheets/folders", { cookie: who })).status, 403);
  }
  assert.equal((await call("/sheets/accounts/rows", { method: "POST", cookie: marketing })).status, 403);
  assert.equal((await call("/sheets/accounts/columns", { method: "POST", cookie: sales, body: { name: NAME, type: "text" } })).status, 403);
  const me = (await call("/auth/me", { cookie: marketing })).body as { permissions: Record<string, string[]> };
  assert.deepEqual([me.permissions.sheets_accounts, me.permissions.sheets_folders, me.permissions.sheets_profile], [undefined, undefined, ["view", "edit"]]);
});

test("«الفولدرز»: the Office Manager makes a folder, puts PDF / Word / images in it, never an .exe or a zip; an empty folder goes", { skip: noStorage }, async () => {
  const f = await call("/sheets/folders", { method: "POST", cookie: office, body: { name: NAME } });
  assert.equal(f.status, 201, JSON.stringify(f.body));
  folderIds.push(f.body.id);
  assert.equal((await call(`/sheets/folders/${f.body.id}`, { method: "PATCH", cookie: office, body: { name: `${NAME} عقود` } })).status, 200);

  assert.equal((await upload(office, "setup.exe", "application/x-msdownload", PNG, "sheets")).status, 400);
  assert.equal((await upload(office, "files.zip", "application/zip", WORD, "sheets")).status, 400);
  assert.equal((await upload(office, "x.docx", DOCX, WORD)).status, 400); // Word without the sheets purpose
  const ids: string[] = [];
  for (const [name, mime, body] of [["a.pdf", "application/pdf", PDF], ["b.docx", DOCX, WORD], ["c.png", "image/png", PNG]] as const) {
    const r = await upload(office, name, mime, body, "sheets");
    assert.equal(r.status, 200, `${name}: ${JSON.stringify(r.body)}`);
    ids.push(r.body.id);
  }
  const added = await call(`/sheets/folders/${f.body.id}/files`, { method: "POST", cookie: office, body: { fileIds: ids } });
  assert.equal(added.status, 201, JSON.stringify(added.body));
  const files = added.body as SheetFileView[];
  assert.deepEqual(files.map((x) => x.name), ["a.pdf", "b.docx", "c.png"].map((n) => `${NAME} ${n}`));
  assert.equal(files[0]!.by, "Nancy Islam");
  assert.equal(files[0]!.size, PDF.length);
  assert.equal(((await call("/sheets/folders", { cookie: office })).body as SheetFolderView[]).find((x) => x.id === f.body.id)?.files, 3);

  const link = await call(`/sheets/folders/${f.body.id}/files/${ids[0]}`, { cookie: office });
  assert.equal(link.status, 200);
  assert.equal((await fetch(link.body.url)).status, 200);
  assert.match((await fetch(link.body.url)).headers.get("content-disposition") ?? "", /^attachment/);
  // client 14/12: «open» shows it in the browser instead of downloading it
  const shown = await call(`/sheets/folders/${f.body.id}/files/${ids[0]}?open=1`, { cookie: office });
  assert.match((await fetch(shown.body.url)).headers.get("content-disposition") ?? "", /^inline/);
  assert.equal((await call(`/sheets/folders/${f.body.id}/files/${ids[0]}`, { cookie: accountant })).status, 403);

  assert.equal((await call(`/sheets/folders/${f.body.id}`, { method: "DELETE", cookie: office })).status, 409); // not empty
  for (const id of ids) assert.equal((await call(`/sheets/folders/${f.body.id}/files/${id}`, { method: "DELETE", cookie: office })).status, 204);
  assert.equal((await call(`/sheets/folders/${f.body.id}`, { method: "DELETE", cookie: office })).status, 204);
  assert.equal(await prisma.auditLog.count({ where: { module: "sheets_folders", entityId: f.body.id } }) >= 7, true);
});

test("«الكومباني بروفايل»: Rahma puts up a new version; sales sees and downloads it but can't replace it", { skip: noStorage }, async () => {
  const pdf = await upload(marketing, "profile.pdf", "application/pdf", PDF, "profile");
  assert.equal(pdf.status, 200, JSON.stringify(pdf.body));
  const put = await call("/sheets/profile", { method: "PUT", cookie: marketing, body: { fileId: pdf.body.id } });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  const seen = (await call("/sheets/profile", { cookie: sales })).body as SheetProfileView;
  assert.equal(seen.label, "Company Profile");
  assert.equal(seen.current?.name, `${NAME} profile.pdf`);
  assert.equal(seen.current?.by, "Rahma Hassan");
  const link = await call("/sheets/profile/file", { cookie: sales });
  assert.equal(link.status, 200);
  assert.equal((await fetch(link.body.url)).status, 200);

  const mine = await upload(sales, "mine.pdf", "application/pdf", PDF);
  assert.equal((await call("/sheets/profile", { method: "PUT", cookie: sales, body: { fileId: mine.body.id } })).status, 403);
  assert.equal(await prisma.auditLog.count({ where: { module: "sheets_profile", entityId: "company", after: { path: ["fileId"], equals: pdf.body.id } } }), 1);
});

test("«Availability»: its own file, same rules as the Company Profile — Rahma replaces it, sales downloads it", { skip: noStorage }, async () => {
  const pdf = await upload(marketing, "units.pdf", "application/pdf", PDF, "sheets");
  assert.equal(pdf.status, 200, JSON.stringify(pdf.body));
  assert.equal((await call("/sheets/availability", { method: "PUT", cookie: marketing, body: { fileId: pdf.body.id } })).status, 200);
  const seen = (await call("/sheets/availability", { cookie: sales })).body as SheetProfileView;
  assert.equal(seen.label, "Availability");
  assert.equal(seen.current?.name, `${NAME} units.pdf`);
  assert.notEqual((await call("/sheets/profile", { cookie: sales })).body.current?.id, pdf.body.id); // the Company Profile is untouched
  assert.equal((await call("/sheets/availability/file", { cookie: sales })).status, 200);
  const mine = await upload(sales, "mine.pdf", "application/pdf", PDF);
  assert.equal((await call("/sheets/availability", { method: "PUT", cookie: sales, body: { fileId: mine.body.id } })).status, 403);
  assert.equal(await prisma.auditLog.count({ where: { module: "sheets_profile", entityId: "availability", after: { path: ["fileId"], equals: pdf.body.id } } }), 1);
});
