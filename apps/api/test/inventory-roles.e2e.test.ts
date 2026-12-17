/**
 * 2.24 · the 5 Nov demo: Manar (Inventory Manager) has no M-10 (clients) in the API; Marwa (Inventory Specialist) opens
 * units but can't add one (more than view is the per-person override).
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { call, session } from "./helpers.ts";

const stamp = String(Date.now());
let manar: string, marwa: string, unitId: string;

before(async () => {
  [manar, marwa] = await Promise.all(["manarahmed@places-egy.com", "marwamostafa@places-egy.com"].map((e) => session(e)));
  unitId = (await prisma.unit.create({ data: { code: `U-R${stamp}`, type: "Rent", project: `E2E roles ${stamp}`, area: "التجمع الخامس", space: 100, condition: "Finished", pdfStatus: "confirmed" } })).id; // a specialist sees what sales sees: confirmed units
});

after(async () => {
  await prisma.unit.deleteMany({ where: { id: unitId } });
  await prisma.$disconnect();
});

// client 14/12 (Nancy): «الملاك» apart from «العملاء» — the Inventory Manager opens the owners, never a client file
test("the Inventory Manager opens the owners only (client 14/12)", async () => {
  const list = await call("/clients?kind=client", { cookie: manar });
  assert.equal(list.status, 200);
  assert.ok(list.body.items.every((r: { kind: string }) => r.kind !== "client"));
  assert.equal((await call("/clients/summary", { cookie: manar })).status, 200);
  assert.equal((await call(`/inventory/units/${unitId}`, { cookie: manar })).status, 200);
});

test("an Inventory Specialist opens a unit, and can't add one", async () => {
  const r = await call(`/inventory/units/${unitId}`, { cookie: marwa });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.code, `U-R${stamp}`);
  assert.equal((await call("/inventory/units", { cookie: marwa })).status, 200);
  assert.equal((await call("/inventory/units", { method: "POST", cookie: marwa, body: {} })).status, 403);
});
