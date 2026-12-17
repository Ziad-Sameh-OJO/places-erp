/**
 * «مواعيد Seats» (finance, client 2/12) against the real API and database: the accountant tells a date column what it
 * means (audited), the Places dashboard's card reads what's coming up, and the daily job tells finance once when a
 * date enters its window and once on its day. A salesperson can't read or set any of it. The job runs on a day in 2031
 * so the other files' rows in the shared sheet stay out of its window.
 */
import { before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import type { SeatDueView, SheetColumnView } from "@places/contracts";
import { localDate } from "@places/domain";
import { call, cleanup, mark, session } from "./helpers.ts";
import { seatsDueTick } from "../../worker/src/processors/seats-due.ts";

const stamp = String(Date.now());
const NAME = `E2E Seats ${stamp}`;
mark(NAME);
const START = new Date();
let accountant: string, sales: string;
let unitCol: string, rentCol: string, dueCol: string, rowId: string;
const columnIds: string[] = [];

before(async () => {
  [accountant, sales] = await Promise.all(["ahmed.ashraf@places-egy.com", "ahmed.ali@places-egy.com"].map((e) => session(e)));
  const by = (await prisma.user.findUniqueOrThrow({ where: { email: "ahmed.ashraf@places-egy.com" } })).id;
  // written straight in, ahead of every other column: sheets.e2e moves its own columns one step at the same time, and
  // a column of ours landing between two of its own would be what it swaps with (adding a column is tested there)
  const col = async (name: string, type: string) => {
    const c = await prisma.sheetColumn.create({ data: { name: `${NAME} ${name}`, type, position: -1000 + columnIds.length, createdById: by } });
    columnIds.push(c.id);
    return c.id;
  };
  unitCol = await col("الوحدة", "text"); rentCol = await col("الإيجار", "number"); dueCol = await col("ميعاد الإيجار", "date");
  const row = await call("/sheets/accounts/rows", { method: "POST", cookie: accountant });
  rowId = row.body.id;
  await call(`/sheets/accounts/rows/${rowId}`, { method: "PATCH", cookie: accountant, body: { columnId: unitCol, value: `${NAME} Unit 12` } });
  await call(`/sheets/accounts/rows/${rowId}`, { method: "PATCH", cookie: accountant, body: { columnId: rentCol, value: "50000" } });
});
cleanup(async () => {
  await prisma.sheetDueAlert.deleteMany({ where: { rowId } });
  await prisma.auditLog.deleteMany({ where: { entityId: { in: [...columnIds, rowId] }, module: "sheets_accounts", at: { gte: new Date(START.getTime() - 5_000) } } });
  await prisma.sheetRow.deleteMany({ where: { id: rowId } });
  await prisma.sheetColumn.deleteMany({ where: { id: { in: columnIds } } });
});

const setDue = (cookie: string, id: string, due: unknown) => call(`/sheets/accounts/columns/${id}/due`, { method: "PUT", cookie, body: { due } });
const setDay = (value: string) => call(`/sheets/accounts/rows/${rowId}`, { method: "PATCH", cookie: accountant, body: { columnId: dueCol, value } });

test("the accountant says what a date column is (audited); only a date column, the amount only from a number column; sales can't", async () => {
  assert.equal((await setDue(sales, dueCol, { kind: "collect", amountColumnId: rentCol, repeat: "monthly", alertDays: 7 })).status, 403);
  assert.equal((await setDue(accountant, unitCol, { kind: "collect", amountColumnId: null, repeat: null, alertDays: null })).status, 400);
  assert.equal((await setDue(accountant, dueCol, { kind: "collect", amountColumnId: unitCol, repeat: null, alertDays: null })).status, 400);
  assert.equal((await setDue(accountant, dueCol, { kind: "later", amountColumnId: null, repeat: null, alertDays: null })).status, 400);
  const r = await setDue(accountant, dueCol, { kind: "collect", amountColumnId: rentCol, repeat: "monthly", alertDays: 7 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual((r.body as SheetColumnView).due, { kind: "collect", amountColumnId: rentCol, repeat: "monthly", alertDays: 7 });
  const audit = await prisma.auditLog.findFirst({ where: { module: "sheets_accounts", entityId: dueCol, action: "update" }, orderBy: { at: "desc" } });
  assert.deepEqual(audit?.before, { due: null });
  assert.deepEqual(audit?.after, { due: { kind: "collect", amountColumnId: rentCol, repeat: "monthly", alertDays: 7 } });
});

test("«مواعيد Seats»: the rent 3 days away is on the card with its amount; sales can't read it", async () => {
  const in3 = new Date(Date.parse(`${localDate(new Date())}T00:00:00Z`) + 3 * 86_400_000).toISOString().slice(0, 10);
  assert.equal((await setDay(in3)).status, 200);
  assert.equal((await call("/sheets/accounts/due", { cookie: sales })).status, 403);
  const r = await call("/sheets/accounts/due", { cookie: accountant });
  assert.equal(r.status, 200);
  const mine = (r.body as SeatDueView[]).filter((i) => i.rowId === rowId);
  assert.deepEqual(mine, [{ rowId, columnId: dueCol, label: `${NAME} Unit 12`, column: `${NAME} ميعاد الإيجار`, kind: "collect", dueOn: in3, daysLeft: 3, amount: "50000" }]);
});

test("the daily job: finance hears once when it enters its window, once on its day, never twice", async () => {
  assert.equal((await setDay("2031-01-05")).status, 200); // monthly: due 5 March 2031
  const accountantId = (await prisma.user.findUniqueOrThrow({ where: { email: "ahmed.ashraf@places-egy.com" } })).id;
  const salesId = (await prisma.user.findUniqueOrThrow({ where: { email: "ahmed.ali@places-egy.com" } })).id;
  const told = () => prisma.notification.findMany({ where: { event: "seats.due", text: { contains: NAME } }, select: { userId: true, text: true, link: true } });

  await seatsDueTick(new Date("2031-03-02T09:30:00Z")); // Sunday 11:30 Cairo, 3 days before
  await seatsDueTick(new Date("2031-03-02T10:30:00Z"));
  const first = (await told()).filter((n) => n.userId === accountantId);
  assert.equal(first.length, 1);
  assert.match(first[0]!.text, /^Seats · هنحصل .*50,000.* · E2E Seats \d+ Unit 12 · E2E Seats \d+ ميعاد الإيجار · ميعاده 5\/3$/);
  assert.equal(first[0]!.link, "/sheets");
  assert.ok(!(await told()).some((n) => n.userId === salesId));

  await seatsDueTick(new Date("2031-03-05T09:30:00Z")); // its day
  await seatsDueTick(new Date("2031-03-05T10:30:00Z"));
  assert.equal((await told()).filter((n) => n.userId === accountantId).length, 2);
});
