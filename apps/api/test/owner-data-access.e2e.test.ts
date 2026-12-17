/**
 * M-03 · client 29/11 «منار فقط اللي بتشوف [بيانات الملاك] وهي بتتحكم في البرميشن مين يشوفها تاني»: Manar opens the
 * owners' data to Sara (inventory_staff), Sara sees the owner's name and phone on a unit, it's audited and she's told;
 * Manar closes it and they're hidden again. Sales and the inventory staff can't open it to anyone (403).
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import type { OwnerDataAccessView } from "@places/contracts";
import { call, session } from "./helpers.ts";

const START = new Date();
const P = `E2E owner data ${START.getTime()}`;
let manar: string, sara: string, sales: string, saraId: string, unitId: string;
let leftId: string | null = null; // a grant this file made for someone outside the offered roles

before(async () => {
  [manar, sara, sales] = await Promise.all(["manarahmed@places-egy.com", "ahmed.eslam@places-egy.com", "mohamed.mohsen@places-egy.com"].map((e) => session(e)));
  saraId = (await prisma.user.findUniqueOrThrow({ where: { email: "ahmed.eslam@places-egy.com" } })).id;
  await prisma.ownerDataAccess.deleteMany({ where: { userId: saraId } });
  const r = await call("/inventory/units", { method: "POST", cookie: manar, body: { type: "Rent", project: `${P} Mivida`, area: "التجمع الخامس", space: 95,
    condition: "متشطب", pricePerSqm: "1100", ownerName: `${P} المالك`, ownerPhone: "01000000777" } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  unitId = (r.body as { id: string }).id;
  await prisma.unit.update({ where: { id: unitId }, data: { pdfStatus: "confirmed" } }); // out of draft (Q15), so the staff see it
});

after(async () => {
  await prisma.ownerDataAccess.deleteMany({ where: { userId: { in: [saraId, ...(leftId ? [leftId] : [])] } } });
  await prisma.auditLog.deleteMany({ where: { OR: [{ entity: "OwnerDataAccess", at: { gte: START } }, { entity: "Unit", entityId: unitId }] } });
  await prisma.notification.deleteMany({ where: { OR: [{ text: { contains: "بيانات الملاك" }, createdAt: { gte: START } }, { text: { contains: P } }] } });
  const owner = (await prisma.unit.findUnique({ where: { id: unitId }, select: { ownerId: true } }))?.ownerId;
  await prisma.unit.deleteMany({ where: { id: unitId } });
  if (owner) await prisma.client.deleteMany({ where: { id: owner } });
  await prisma.$disconnect();
});

const unitAs = async (cookie: string) => {
  const r = await call(`/inventory/units/${unitId}`, { cookie });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body as { ownerName?: string | null; ownerPhone?: string | null };
};

test("a salesperson can't see or change who sees the owners' data", async () => {
  for (const cookie of [sales]) {
    assert.equal((await call("/inventory/owner-data-access", { cookie })).status, 403);
    assert.equal((await call(`/inventory/owner-data-access/${saraId}`, { method: "PUT", cookie, body: { on: true } })).status, 403);
  }
});

test("Manar opens the owners' data to Ahmed Islam (client 14/12: only the Office Manager and the Super Admins are offered), then closes it", async () => {
  assert.ok(!(await unitAs(sara)).ownerName, "hidden from everyone but the Inventory Manager by default (2.36)");

  const list = (await call("/inventory/owner-data-access", { cookie: manar })).body as OwnerDataAccessView;
  assert.ok(list.people.some((p) => p.userId === saraId));
  // client 14/12 «سيب بس نانسي واحمد اسلام ومحمد صفوت»: an Inventory Specialist or a salesperson isn't offered, nor can be given it
  const others = await prisma.user.findMany({ where: { email: { in: ["sara.abdelhalim@places.com", "mohamed.mohsen@places-egy.com"] } }, select: { id: true } });
  assert.ok(others.length === 2 && others.every((o) => !list.people.some((p) => p.userId === o.id)));
  assert.equal((await call(`/inventory/owner-data-access/${others[0]!.id}`, { method: "PUT", cookie: manar, body: { on: true } })).status, 404);
  assert.ok(!list.on.includes(saraId));

  assert.equal((await call(`/inventory/owner-data-access/${saraId}`, { method: "PUT", cookie: manar, body: { on: true } })).status, 204);
  const shown = await unitAs(sara);
  assert.equal(shown.ownerName, `${P} المالك`);
  assert.equal(shown.ownerPhone, "01000000777");
  assert.ok(((await call("/inventory/owner-data-access", { cookie: manar })).body as OwnerDataAccessView).on.includes(saraId));
  assert.equal(await prisma.auditLog.count({ where: { entity: "OwnerDataAccess", entityId: saraId, action: "grant", at: { gte: START } } }), 1);
  assert.equal(await prisma.notification.count({ where: { userId: saraId, text: { contains: "سمحتلك تشوف بيانات الملاك" }, createdAt: { gte: START } } }), 1);

  assert.equal((await call(`/inventory/owner-data-access/${saraId}`, { method: "PUT", cookie: manar, body: { on: false } })).status, 204);
  assert.ok(!(await unitAs(sara)).ownerName);
  assert.ok(!(await unitAs(sara)).ownerPhone);
  assert.equal(await prisma.auditLog.count({ where: { entity: "OwnerDataAccess", entityId: saraId, action: "revoke", at: { gte: START } } }), 1);
});

test("a grant whose holder isn't offered any more (their role changed) still applies, so Manar can still switch it off", async () => {
  const left = await prisma.user.findUniqueOrThrow({ where: { email: "sara.abdelhalim@places.com" }, select: { id: true } });
  assert.equal(await prisma.ownerDataAccess.count({ where: { userId: left.id } }), 0, "no grant for this person in the seed");
  leftId = left.id;
  const manarId = (await prisma.user.findUniqueOrThrow({ where: { email: "manarahmed@places-egy.com" } })).id;
  await prisma.ownerDataAccess.create({ data: { userId: left.id, grantedById: manarId } }); // given while they were offered it
  const list = (await call("/inventory/owner-data-access", { cookie: manar })).body as OwnerDataAccessView;
  assert.ok(list.on.includes(left.id) && list.people.some((p) => p.userId === left.id), "listed, to be switched off");
  assert.equal((await call(`/inventory/owner-data-access/${left.id}`, { method: "PUT", cookie: manar, body: { on: true } })).status, 204, "already on: nothing changes");
  assert.equal((await call(`/inventory/owner-data-access/${left.id}`, { method: "PUT", cookie: manar, body: { on: false } })).status, 204);
  assert.equal(await prisma.ownerDataAccess.count({ where: { userId: left.id } }), 0);
  assert.equal(await prisma.auditLog.count({ where: { entity: "OwnerDataAccess", entityId: left.id, action: "revoke", at: { gte: START } } }), 1);
  // switched off, they're not offered again
  assert.ok(!((await call("/inventory/owner-data-access", { cookie: manar })).body as OwnerDataAccessView).people.some((p) => p.userId === left.id));
  assert.equal((await call(`/inventory/owner-data-access/${left.id}`, { method: "PUT", cookie: manar, body: { on: true } })).status, 404);
});
