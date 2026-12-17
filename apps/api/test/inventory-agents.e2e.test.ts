/**
 * Client 14/12 · Manar's outside agents for the unit's «Agent»: she adds one, renames it (the unit reads the new name)
 * and removes it from the list (the unit keeps it); anyone else may read the list, not change it.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import type { InventoryAgentView, UnitDetail } from "@places/contracts";
import { call, session } from "./helpers.ts";

const T = `AGT${Date.now().toString(36)}`;
let manar: string, sales: string, unitId: string;
const agentIds: string[] = [];

before(async () => {
  [manar, sales] = await Promise.all(["manarahmed@places-egy.com", "anasharirah@places-egy.com"].map((e) => session(e)));
  unitId = (await prisma.unit.create({ data: { code: `U-${T}`, type: "Rent", project: `${T} مشروع`, area: "التجمع الخامس", space: 300, condition: "Finished" } })).id;
});

after(async () => {
  await prisma.unit.deleteMany({ where: { id: unitId } });
  if (agentIds.length) {
    await prisma.auditLog.deleteMany({ where: { entityId: { in: agentIds } } });
    await prisma.inventoryAgent.deleteMany({ where: { id: { in: agentIds } } });
  }
  await prisma.$disconnect();
});

test("client 14/12 · Manar adds, renames and removes an outside agent; the unit keeps the name it reads", async () => {
  const add = await call("/inventory/agents", { method: "POST", cookie: manar, body: { name: `${T} Agent`, phone: "01012345678" } });
  assert.equal(add.status, 201);
  const a = (add.body as InventoryAgentView[]).find((x) => x.name === `${T} Agent`)!;
  agentIds.push(a.id);
  assert.deepEqual([a.phone, a.units], ["01012345678", 0]);
  // the same name twice is refused
  assert.equal((await call("/inventory/agents", { method: "POST", cookie: manar, body: { name: `${T} Agent` } })).status, 409);

  await prisma.unit.update({ where: { id: unitId }, data: { outsideAgentId: a.id } });
  const ren = await call(`/inventory/agents/${a.id}`, { method: "PUT", cookie: manar, body: { name: `${T} New name` } });
  assert.equal(ren.status, 200);
  assert.equal((ren.body as InventoryAgentView[]).find((x) => x.id === a.id)?.units, 1);
  const u = (await call(`/inventory/units/${unitId}`, { cookie: manar })).body as UnitDetail;
  assert.deepEqual(u.agent, { id: a.id, name: `${T} New name`, outside: true });

  const del = await call(`/inventory/agents/${a.id}`, { method: "DELETE", cookie: manar });
  assert.equal(del.status, 200);
  assert.ok(!(del.body as InventoryAgentView[]).some((x) => x.id === a.id)); // off the list…
  assert.equal(((await call(`/inventory/units/${unitId}`, { cookie: manar })).body as UnitDetail).agent?.name, `${T} New name`); // …kept on the unit
  assert.ok(await prisma.auditLog.findFirst({ where: { entity: "InventoryAgent", entityId: a.id, action: "delete" } }));
});

test("client 14/12 · a salesperson can't change Manar's list", async () => {
  assert.equal((await call("/inventory/agents", { method: "POST", cookie: sales, body: { name: `${T} Nope` } })).status, 403);
});
