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
let manar: string, sales: string, randa: string;
const ids: string[] = [], tabIds: string[] = [], areaTabIds: string[] = [];

before(async () => {
  [manar, sales, randa] = await Promise.all(["manarahmed@places-egy.com", "mohamed.mohsen@places-egy.com", "randa.mohamed@places-egy.com"].map((e) => session(e)));
  for (const area of ["التجمع الخامس", "الشيخ زايد", "التجمع الخامس"]) {
    const r = await call("/inventory/units", { method: "POST", cookie: manar, body: { type: "Rent", project: `${P} ${ids.length}`, area, space: 150, condition: "متشطب", pricePerSqm: "400" } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    ids.push(r.body.id);
  }
  await prisma.unit.updateMany({ where: { id: { in: ids } }, data: { status: "rented" } }); // rented (the rent flow has its own tests)
});

after(async () => {
  await prisma.auditLog.deleteMany({ where: { OR: [{ entityId: { in: [...ids, ...tabIds, ...areaTabIds] } }] } });
  await prisma.unit.deleteMany({ where: { id: { in: ids } } });
  await prisma.rentedTab.deleteMany({ where: { id: { in: tabIds } } });
  await prisma.areaTab.deleteMany({ where: { id: { in: areaTabIds } } });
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

test("an area tab picked on another tab stays on the Rented sheet's list, so its tabs count within it too", async () => {
  const min = 900_000 + (START.getTime() % 100_000) * 2; // a range of its own: no other file's tab is the same
  const made = await call("/inventory/area-tabs", { method: "POST", cookie: manar, body: { min, max: min + 1 } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  areaTabIds.push(made.body.id);
  await prisma.unit.updateMany({ where: { id: { in: ids } }, data: { areaTabId: made.body.id } }); // Manar's pick wins over the space
  const within = (await call(`/inventory/rented-tabs?${q}&tabId=${made.body.id}`, { cookie: manar })).body as { id: string; count: number }[];
  assert.equal((await call(`/inventory/units?${q}&view=rented&tabId=${made.body.id}`, { cookie: manar })).body.total, 3);
  assert.deepEqual([count(within, "rented-new-cairo"), count(within, "rented-zayed"), count(within, "rented-clinic")], [1, 1, 1]);
});

test("M-09: the tab counts never search an owner's name hidden from the reader (Randa), as the list doesn't", async () => {
  const token = `Owner${START.getTime()}`;
  const r = await call("/inventory/units", { method: "POST", cookie: manar, body: { type: "Rent", project: `${P} available`, area: "التجمع الخامس", space: 150, condition: "متشطب", pricePerSqm: "400", ownerName: token } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  ids.push(r.body.id);
  await prisma.unit.update({ where: { id: r.body.id }, data: { areaTabId: areaTabIds[0]! } }); // in an area tab whatever the seeded ones are
  await prisma.unit.update({ where: { id: ids[0] }, data: { ownerName: token } }); // a rented one by the same owner's name
  const total = (cookie: string, view: string) => call(`/inventory/units?q=${token}&view=${view}`, { cookie }).then((x) => x.body.total as number);
  const counts = (cookie: string, path: string) => call(`/inventory/${path}?q=${token}`, { cookie }).then((x) => x.body as { id: string; count: number }[]);
  const sum = async (cookie: string, path: string) => (await counts(cookie, path)).reduce((n, t) => n + t.count, 0);
  // Manar sees the owners: her list and her tabs find them
  assert.deepEqual([await total(manar, "available"), await total(manar, "rented")], [1, 1]);
  assert.equal(count(await counts(manar, "rented-tabs"), "rented-new-cairo"), 1);
  assert.equal(await sum(manar, "area-tabs"), 1);
  // Randa keeps the inventory but the owner's name is hidden from her (2.36): nothing found, not even as a count
  assert.deepEqual([await total(randa, "available"), await total(randa, "rented")], [0, 0]);
  assert.equal(await sum(randa, "rented-tabs"), 0);
  assert.equal(await sum(randa, "area-tabs"), 0);
});
