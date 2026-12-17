/**
 * client 14/12 «اوديه سولد لو كان ريسيل»: a Resale unit picked on the sheet goes to «Rented / Sold» (Manar only, audited),
 * and back if it was a mistake; a Rent unit isn't sold, and a salesperson can't.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { call, session } from "./helpers.ts";

const START = new Date(), P = `E2E sold ${START.getTime()}`;
let manar: string, sales: string;
const ids: string[] = [];

before(async () => {
  [manar, sales] = await Promise.all(["manarahmed@places-egy.com", "mohamed.mohsen@places-egy.com"].map((e) => session(e)));
  for (const type of ["Resale", "Rent"]) {
    const r = await call("/inventory/units", { method: "POST", cookie: manar, body: { type, project: `${P} ${type}`, area: "التجمع الخامس", space: 150, condition: "متشطب", pricePerSqm: "40000" } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    ids.push(r.body.id);
  }
});

after(async () => {
  await prisma.auditLog.deleteMany({ where: { entityId: { in: ids } } });
  await prisma.notification.deleteMany({ where: { text: { contains: P }, createdAt: { gte: START } } });
  await prisma.task.deleteMany({ where: { unitId: { in: ids } } });
  await prisma.unit.deleteMany({ where: { id: { in: ids } } });
  await prisma.$disconnect();
});

test("client 14/12: a salesperson can't mark a unit sold", async () => {
  assert.equal((await call(`/inventory/units/${ids[0]}/sold`, { method: "POST", cookie: sales, body: {} })).status, 403);
});

test("client 14/12: Manar marks a Resale unit sold (audited), not twice, and undoes it; a Rent unit isn't sold", async () => {
  const r = await call(`/inventory/units/${ids[0]}/sold`, { method: "POST", cookie: manar, body: {} });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.status, "sold");
  assert.equal(await prisma.auditLog.count({ where: { entityId: ids[0], action: "sold-outside" } }), 1);
  // client 14/12 «افصل الرينتد والسولد»: it's on the Sold tab, not the Rented one
  const q = encodeURIComponent(P);
  const tabs = (await call(`/inventory/units/tabs?q=${q}`, { cookie: manar })).body;
  assert.deepEqual([tabs.sold, tabs.rented, tabs.closed], [1, 0, 1]);
  const soldList = (await call(`/inventory/units?q=${q}&view=sold`, { cookie: manar })).body.items.map((u: { id: string }) => u.id);
  const rentedList = (await call(`/inventory/units?q=${q}&view=rented`, { cookie: manar })).body.items.map((u: { id: string }) => u.id);
  assert.deepEqual([soldList, rentedList], [[ids[0]], []]);
  assert.equal((await call(`/inventory/units/${ids[0]}/sold`, { method: "POST", cookie: manar, body: {} })).status, 400);
  const back = await call(`/inventory/units/${ids[0]}/sold`, { method: "DELETE", cookie: manar });
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.equal(back.body.status, "available");
  assert.equal((await call(`/inventory/units/${ids[1]}/sold`, { method: "POST", cookie: manar, body: {} })).status, 400);
});
