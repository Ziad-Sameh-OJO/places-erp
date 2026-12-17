/**
 * Client 2/12 · «امسح» many leads at once from the archive (the Draft Admin / Taken back tabs): only the tab's people who
 * hold «leads: delete» (the admin by default; Operations has no «delete» in the matrix), only rows of that tab, each
 * lead archived (never hard-deleted) and audited. Leads made here are in their own area and removed in `after`.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { call, mark, session } from "./helpers.ts";

const stamp = String(Date.now());
let admin: string, sales: string, ops: string;
const L: string[] = []; // the leads; L[0..2] in the Draft Admin, L[3] in the Taken back
const D: string[] = []; // their Draft rows

before(async () => {
  [admin, sales, ops] = await Promise.all(["ahmed.eslam@places-egy.com", "salah.eldeen@places-egy.com", "hebasalah@places-egy.com"].map((e) => session(e)));
  for (let n = 0; n < 4; n++) {
    const kind = n < 3 ? "admin" : "draft";
    const lead = await prisma.lead.create({ data: {
      code: `L-DD${stamp}${n}`, name: `E2E ${stamp} DD ${n}`, phones: [`0105${stamp.slice(-7)}${n}`], area: `E2E DD ${stamp}`, type: "Rent", channel: "Facebook",
      createdById: "e2e", stage: "NOT_INTERESTED", touched: true, draft: kind,
    } });
    L.push(lead.id);
    D.push((await prisma.leadDraft.create({ data: { leadId: lead.id, kind, stage: "NOT_INTERESTED" } })).id);
  }
  mark(...L);
});

after(async () => {
  await prisma.auditLog.deleteMany({ where: { entity: "Lead", entityId: { in: L } } });
  await prisma.lead.deleteMany({ where: { id: { in: L } } });
  await prisma.$disconnect();
});

const del = (cookie: string, kind: string, ids: string[]) => call("/leads/drafts/delete", { method: "POST", cookie, body: { kind, ids } });
const tab = async (cookie: string, kind: string) => ((await call(`/leads/drafts?kind=${kind}`, { cookie })).body as Array<{ id: string }>).map((r) => r.id);

test("a salesperson, and Operations without «leads: delete», get 403; nothing moves", async () => {
  assert.equal((await del(sales, "admin", [D[0]!])).status, 403);
  assert.equal((await del(ops, "admin", [D[0]!])).status, 403);
  assert.equal((await prisma.lead.count({ where: { id: { in: L }, archivedAt: { not: null } } })), 0);
});

test("an id outside the tab refuses the whole request: nothing is deleted", async () => {
  const r = await del(admin, "admin", [D[0]!, D[3]!]); // D[3] is in the Taken back, not the Draft Admin
  assert.equal(r.status, 400);
  assert.equal((await prisma.lead.count({ where: { id: { in: L }, archivedAt: { not: null } } })), 0);
  assert.equal((await del(admin, "admin", ["nope"])).status, 400);
});

test("the admin deletes exactly the picked rows: they leave the tab, the others stay; each lead audited", async () => {
  const r = await del(admin, "admin", [D[0]!, D[1]!]);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { done: 2 });
  const left = await tab(admin, "admin");
  assert.ok(!left.includes(D[0]!) && !left.includes(D[1]!));
  assert.ok(left.includes(D[2]!));
  assert.ok((await tab(admin, "draft")).includes(D[3]!));
  const leads = await prisma.lead.findMany({ where: { id: { in: L } }, select: { id: true, archivedAt: true } });
  assert.deepEqual(leads.filter((l) => l.archivedAt).map((l) => l.id).sort(), [L[0]!, L[1]!].sort()); // archived, not hard-deleted
  const audit = await prisma.auditLog.findMany({ where: { entity: "Lead", entityId: { in: L }, action: "archive" } });
  assert.deepEqual(audit.map((a) => a.entityId).sort(), [L[0]!, L[1]!].sort());
  assert.equal((await del(admin, "admin", [D[0]!])).status, 400); // already gone
});
