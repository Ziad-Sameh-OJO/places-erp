/**
 * «Seats · الربحية» (finance, client 2/12) against the real API and database: the accountant tells the sheet which
 * column holds each input (audited, one column per role, the right type), and every building's gross / net profit comes
 * from its own row: the rents with their yearly increases, the fit-out and other expenses spread over the client's
 * contract. A salesperson can't read or set any of it.
 */
import { before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import type { SeatProfitView, SheetColumnView } from "@places/contracts";
import { call, cleanup, mark, session } from "./helpers.ts";

const stamp = String(Date.now());
const NAME = `E2E Profit ${stamp}`;
mark(NAME);
const START = new Date();
let accountant: string, sales: string;
const columnIds: string[] = [], rowIds: string[] = [];
const col: Record<string, string> = {};

before(async () => {
  [accountant, sales] = await Promise.all(["ahmed.ashraf@places-egy.com", "ahmed.ali@places-egy.com"].map((e) => session(e)));
  const by = (await prisma.user.findUniqueOrThrow({ where: { email: "ahmed.ashraf@places-egy.com" } })).id;
  // written straight in, ahead of every other column, so sheets.e2e's one-step moves never swap with one of ours
  for (const [key, type] of [["name", "text"], ["l", "number"], ["c", "number"], ["lp", "number"], ["cp", "number"], ["ls", "date"], ["cs", "date"], ["ce", "date"]] as const) {
    const c = await prisma.sheetColumn.create({ data: { name: `${NAME} ${key}`, type, position: -2000 + columnIds.length, createdById: by } });
    columnIds.push(c.id); col[key] = c.id;
  }
});
cleanup(async () => {
  await prisma.auditLog.deleteMany({ where: { entityId: { in: [...columnIds, ...rowIds] }, module: "sheets_accounts", at: { gte: new Date(START.getTime() - 5_000) } } });
  await prisma.sheetRow.deleteMany({ where: { id: { in: rowIds } } });
  await prisma.sheetColumn.deleteMany({ where: { id: { in: columnIds } } });
});

const setRole = (cookie: string, id: string, role: string | null) => call(`/sheets/accounts/columns/${id}/role`, { method: "PUT", cookie, body: { role } });
async function building(cells: Record<string, string>) {
  const row = await call("/sheets/accounts/rows", { method: "POST", cookie: accountant });
  rowIds.push(row.body.id);
  for (const [columnId, value] of Object.entries(cells)) {
    const r = await call(`/sheets/accounts/rows/${row.body.id}`, { method: "PATCH", cookie: accountant, body: { columnId, value } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  }
  return row.body.id as string;
}

test("the accountant maps each input to a column (audited): the right type only, one column per role; sales can't", async () => {
  assert.equal((await setRole(sales, col.l!, "landlordRent")).status, 403);
  assert.equal((await setRole(accountant, col.name!, "landlordRent")).status, 400);
  assert.equal((await setRole(accountant, col.l!, "clientStart")).status, 400);
  assert.equal((await setRole(accountant, "sheet-fixed-fitout", "landlordRent")).status, 409);
  const roles: [string, string][] = [["l", "landlordRent"], ["c", "clientRent"], ["lp", "landlordIncrease"], ["cp", "clientIncrease"], ["ls", "landlordStart"], ["cs", "clientStart"], ["ce", "clientEnd"]];
  for (const [key, role] of roles) {
    const r = await setRole(accountant, col[key]!, role);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((r.body as SheetColumnView).profitRole, role);
  }
  assert.equal((await setRole(accountant, col.c!, "landlordRent")).status, 409); // already on «l»
  const audit = await prisma.auditLog.findFirst({ where: { module: "sheets_accounts", entityId: col.l!, action: "update" }, orderBy: { at: "desc" } });
  assert.deepEqual([audit?.before, audit?.after], [{ profitRole: null }, { profitRole: "landlordRent" }]);
});

test("«الربحية»: a building's gross and net by month and quarter from its own row; a row missing an input says what", async () => {
  // rented at 40,000 from 1/1/2025 (+10%), let at 60,000 from 1/8/2025 to 31/7/2030 (+10%), 600,000 fit-out, 120,000 expenses
  const b = await building({ [col.name!]: `${NAME} مبنى`, [col.l!]: "40000", [col.c!]: "60000", [col.lp!]: "10", [col.cp!]: "10", [col.ls!]: "2025-01-01", [col.cs!]: "2025-08-01", [col.ce!]: "2030-07-31", "sheet-fixed-fitout": "600000", "sheet-fixed-expenses": "120000" });
  const missing = await building({ [col.name!]: `${NAME} ناقص`, [col.l!]: "40000", [col.cs!]: "2025-08-01", [col.ce!]: "2030-07-31" });

  assert.equal((await call("/sheets/accounts/profit?period=2026-Q3", { cookie: sales })).status, 403);
  assert.equal((await call("/sheets/accounts/profit?period=2026-13", { cookie: accountant })).status, 400);
  const q3 = await call("/sheets/accounts/profit?period=2026-Q3", { cookie: accountant });
  assert.equal(q3.status, 200, JSON.stringify(q3.body));
  const view = q3.body as SeatProfitView;
  const mine = view.rows.find((r) => r.rowId === b)!;
  // the client's anniversary in August: 60,000 + 66,000 × 2 − 44,000 × 3 = 60,000 gross; − 12,000 × 3 = 24,000 net
  assert.deepEqual([mine.label, mine.gross, mine.net, mine.payback, mine.missing], [`${NAME} مبنى`, "60000.00", "24000.00", 31, []]);
  assert.deepEqual(view.rows.find((r) => r.rowId === missing)!.missing, ["إيجار العميل الشهري"]);
  assert.ok(view.now.month && view.now.quarter && view.now.year);

  const jan = (await call("/sheets/accounts/profit?period=2026-01", { cookie: accountant })).body as SeatProfitView;
  assert.deepEqual([jan.rows.find((r) => r.rowId === b)!.gross, jan.rows.find((r) => r.rowId === b)!.net], ["16000.00", "4000.00"]);
});
