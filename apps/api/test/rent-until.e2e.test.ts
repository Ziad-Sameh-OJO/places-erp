/**
 * Client 29/11 (M-03) end-to-end: a rented Rent unit's «مؤجرة لحد» and Manar's alarm before it. «اتأجرت» (rented
 * outside us) is Manar's only (sales and the inventory team 403), she changes the dates later, «اتفضت» reopens it, and
 * the daily job sends one task + notification on the alarm day, never a second.
 * Manar = inventory, Sara = inventory_staff, Mohamed Mohsen = sales.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { call, session } from "./helpers.ts";
import { rentEndingTick } from "../../worker/src/processors/rent-ending.ts";

const START = new Date();
const stamp = String(START.getTime());
const P = `E2E ${stamp} إيجار`;
const SUNDAY = new Date("2026-11-08T09:30:00Z"); // 11:30 Cairo, a working day
let manar: string, sara: string, sales: string, manarId: string;
let unitId: string, code: string;

before(async () => {
  [manar, sara, sales] = await Promise.all(["manarahmed@places-egy.com", "sara.abdelhalim@places.com", "mohamed.mohsen@places-egy.com"].map((e) => session(e)));
  manarId = (await prisma.user.findUniqueOrThrow({ where: { email: "manarahmed@places-egy.com" } })).id;
  const r = await call("/inventory/units", { method: "POST", cookie: manar, body: { type: "Rent", project: P, area: "التجمع الخامس", space: 200, condition: "متشطب", pricePerSqm: "800" } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  ({ id: unitId, code } = r.body as { id: string; code: string });
  // its last update a while ago: «اتأجرت» counts as the owner update
  await prisma.unit.update({ where: { id: unitId }, data: { lastOwnerUpdateAt: new Date("2026-01-01T10:00:00Z") } });
});

after(async () => {
  const tasks = await prisma.task.findMany({ where: { unitId }, select: { id: true } });
  await prisma.notification.deleteMany({ where: { OR: [{ text: { contains: code } }, ...tasks.map((t) => ({ link: { contains: t.id } }))], createdAt: { gte: START } } });
  await prisma.auditLog.deleteMany({ where: { entityId: { in: [unitId, ...tasks.map((t) => t.id)] } } });
  await prisma.task.deleteMany({ where: { unitId } });
  await prisma.unit.deleteMany({ where: { id: unitId } });
  await prisma.$disconnect();
});

type Rent = { status: string; rentedUntil: string | null; rentAlertOn: string | null; alertMonthsBefore: number | null; lastOwnerUpdateAt: string };
const unit = async () => (await call(`/inventory/units/${unitId}`, { cookie: manar })).body as Rent;
const rented = (cookie: string, body: object) => call(`/inventory/units/${unitId}/rented`, { method: "POST", cookie, body });

test("«اتأجرت» is Manar's: sales and the inventory team get 403", async () => {
  assert.equal((await rented(sales, { rentedUntil: "2099-05-12" })).status, 403);
  assert.equal((await rented(sara, { rentedUntil: "2099-05-12" })).status, 403);
  assert.equal((await unit()).status, "available");
});

test("Manar marks it rented outside us: «مؤجرة لحد» required, the alarm 1 to 24 months before, an owner update", async () => {
  assert.equal((await rented(manar, {})).status, 400);
  assert.equal((await rented(manar, { rentedUntil: "2020-01-01" })).status, 400, "a past day");
  assert.equal((await rented(manar, { rentedUntil: "2099-05-12", alertMonthsBefore: 25 })).status, 400);
  const r = await rented(manar, { rentedUntil: "2099-08-31", alertMonthsBefore: 6, comment: "المالك قال اتأجرت" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const u = await unit();
  assert.deepEqual([u.status, u.rentedUntil, u.rentAlertOn, u.alertMonthsBefore], ["rented", "2099-08-31", "2099-02-28", 6]);
  assert.ok(Date.parse(u.lastOwnerUpdateAt) >= START.getTime(), "the owner update is today");
  const audit = await prisma.auditLog.findFirst({ where: { entity: "Unit", entityId: unitId, action: "rented-outside", userId: manarId } });
  assert.ok(audit, "audited");
  assert.equal((await rented(manar, { rentedUntil: "2099-05-12" })).status, 400, "already rented");
});

test("Manar changes the dates: the alarm moves with «مؤجرة لحد»; sales 403", async () => {
  const put = (cookie: string, body: object) => call(`/inventory/units/${unitId}/rent-dates`, { method: "PUT", cookie, body });
  assert.equal((await put(sales, { rentedUntil: "2099-12-01" })).status, 403);
  assert.equal((await put(sara, { rentedUntil: "2099-12-01" })).status, 403);
  const r = await put(manar, { rentedUntil: "2099-12-01", alertMonthsBefore: 3 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const u = await unit();
  assert.deepEqual([u.rentedUntil, u.rentAlertOn, u.alertMonthsBefore], ["2099-12-01", "2099-09-01", 3]);
  assert.ok(await prisma.auditLog.findFirst({ where: { entity: "Unit", entityId: unitId, action: "rent-dates" } }));
});

test("the alarm day comes: one task + one notification for Manar, and not again on the next run", async () => {
  await prisma.unit.update({ where: { id: unitId }, data: { rentedUntil: new Date("2027-05-08T00:00:00Z"), rentAlertOn: new Date("2026-11-08T00:00:00Z"), rentAlertSentAt: null } });
  await rentEndingTick(SUNDAY);
  const tasks = await prisma.task.findMany({ where: { unitId } });
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0]!.toUserId, manarId);
  assert.equal(tasks[0]!.byUserId, null); // the system
  const told = await prisma.notification.findMany({ where: { event: "unit.rent_ending", userId: manarId, text: { contains: code } } });
  assert.equal(told.length, 1);
  assert.match(told[0]!.text, /هتفضى يوم 8\/5\/2027 · كلّم المالك/);
  assert.ok((await prisma.unit.findUniqueOrThrow({ where: { id: unitId } })).rentAlertSentAt);

  await rentEndingTick(SUNDAY);
  await rentEndingTick(new Date(SUNDAY.getTime() + 86_400_000));
  assert.equal(await prisma.task.count({ where: { unitId } }), 1);
  assert.equal(await prisma.notification.count({ where: { event: "unit.rent_ending", text: { contains: code } } }), 1);
});

test("«اتفضت»: the Rent side is available again and the dates are gone", async () => {
  assert.equal((await call(`/inventory/units/${unitId}/rented`, { method: "DELETE", cookie: sales })).status, 403);
  const r = await call(`/inventory/units/${unitId}/rented`, { method: "DELETE", cookie: manar });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const u = await unit();
  assert.deepEqual([u.status, u.rentedUntil, u.rentAlertOn], ["available", null, null]);
  assert.equal((await prisma.unit.findUniqueOrThrow({ where: { id: unitId } })).rentAlertSentAt, null);
});
