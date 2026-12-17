/**
 * client 14/12: the «Rented» sheet is split at the bottom like the Excel (Rented New Cairo, Rented Zayed, Rented
 * Clinic…). A tab takes the rented units in its areas, Manar's own pick wins, and she adds / renames / removes tabs
 * (audited); a salesperson can't.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { call, session } from "./helpers.ts";

const START = new Date(), P = `E2E rented tabs ${START.getTime()}`;
let manar: string, sales: string;
const ids: string[] = [], tabIds: string[] = [];

before(async () => {
  [manar, sales] = await Promise.all(["manarahmed@places-egy.com", "mohamed.mohsen@places-egy.com"].map((e) => session(e)));
  for (const area of ["التجمع الخامس", "الشيخ زايد", "التجمع الخامس"]) {
    const r = await call("/inventory/units", { method: "POST", cookie: manar, body: { type: "Rent", project: `${P} ${ids.length}`, area, space: 150, condition: "متشطب", pricePerSqm: "400" } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    ids.push(r.body.id);
  }
  await prisma.unit.updateMany({ where: { id: { in: ids } }, data: { status: "rented" } }); // rented (the rent flow has its own tests)
});

after(async () => {
  await prisma.auditLog.deleteMany({ where: { OR: [{ entityId: { in: [...ids, ...tabIds] } }] } });
  await prisma.unit.deleteMany({ where: { id: { in: ids } } });
  await prisma.rentedTab.deleteMany({ where: { id: { in: tabIds } } });
  await prisma.$disconnect();
});

const q = `q=${encodeURIComponent(P)}`;
const tabs = async () => (await call(`/inventory/rented-tabs?${q}`, { cookie: manar })).body as { id: string; name: string; count: number }[];
const count = (all: { id: string; count: number }[], id: string) => all.find((t) => t.id === id)?.count;

test("client 14/12: a salesperson can't change the Rented tabs", async () => {
  assert.equal((await call("/inventory/rented-tabs", { method: "POST", cookie: sales, body: { name: `${P} x`, areas: [] } })).status, 403);
});

test("client 14/12: the Rented tabs split the rented units by area; Manar's pick wins; she adds, renames and removes a tab", async () => {
  const seeded = await tabs();
  assert.ok(seeded.some((t) => t.name === "Rented New Cairo") && seeded.some((t) => t.name === "Rented Clinic"));
  assert.equal(count(seeded, "rented-new-cairo"), 2);
  assert.equal(count(seeded, "rented-zayed"), 1);
  assert.equal(count(seeded, "rented-clinic"), 0);

  // a unit Manar put in «Rented Clinic» leaves New Cairo
  await prisma.unit.update({ where: { id: ids[2] }, data: { rentedTabId: "rented-clinic" } });
  const now = await tabs();
  assert.deepEqual([count(now, "rented-new-cairo"), count(now, "rented-clinic")], [1, 1]);
  const clinic = (await call(`/inventory/units?${q}&view=rented&rentedTabId=rented-clinic`, { cookie: manar })).body.items.map((u: { id: string }) => u.id);
  assert.deepEqual(clinic, [ids[2]]);

  const made = await call("/inventory/rented-tabs", { method: "POST", cookie: manar, body: { name: `${P} Maadi`, areas: ["الشيخ زايد"] } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  tabIds.push(made.body.id);
  assert.equal((await call("/inventory/rented-tabs", { method: "POST", cookie: manar, body: { name: `${P} Maadi`, areas: [] } })).status, 409);
  assert.equal((await call(`/inventory/rented-tabs/${made.body.id}`, { method: "PUT", cookie: manar, body: { name: `${P} Zayed 2`, areas: ["الشيخ زايد"] } })).status, 200);
  assert.equal(count(await tabs(), made.body.id), 1);
  assert.equal((await call(`/inventory/rented-tabs/${made.body.id}`, { method: "DELETE", cookie: manar })).status, 204);
  assert.equal(await prisma.auditLog.count({ where: { entity: "RentedTab", entityId: made.body.id } }), 3);
});
