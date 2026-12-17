/**
 * Client 14/12: «Bulk Edit» — the fields picked go to every ticked lead, the rest of each stays its own — and «امسح»
 * to the Trash, out of every list, with «رجّع» back where it was. Ahmed Islam = Super Admin (leads: delete),
 * Mohamed Mohsen = sales (edit, no delete). Made-up leads, mobiles 0105555xxxx.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { call, session } from "./helpers.ts";

const stamp = String(Date.now());
const P = `E2E ${stamp} TR`;
const code = (n: number) => `L-T${stamp}${n}`;
const phone = (n: number) => `0105${stamp.slice(-6)}${n}`;
let admin: string, sales: string;
const ids: string[] = [];

before(async () => {
  [admin, sales] = await Promise.all(["ahmed.eslam@places-egy.com", "mohamed.mohsen@places-egy.com"].map((e) => session(e)));
  const mohsen = await prisma.employee.findFirstOrThrow({ where: { user: { email: "mohamed.mohsen@places-egy.com" } }, select: { id: true } });
  for (let n = 1; n <= 4; n++) {
    const l = await prisma.lead.create({ data: {
      code: code(n), name: `${P} عميل ${n}`, phones: [phone(n)], area: "التجمع الخامس", type: "Rent", space: 100 * n, channel: "Facebook",
      assignedToId: mohsen.id, createdById: "e2e", note: `ملاحظة ${n}`, ...(n === 4 ? { stage: "DONE_DEAL" as const } : {}),
    } });
    ids.push(l.id);
  }
});
after(async () => {
  await prisma.auditLog.deleteMany({ where: { entity: "Lead", entityId: { in: ids } } });
  await prisma.leadActivity.deleteMany({ where: { leadId: { in: ids } } });
  await prisma.lead.deleteMany({ where: { OR: [{ id: { in: ids } }, { name: { startsWith: P } }] } });
  await prisma.$disconnect();
});

test("Bulk Edit: what's filled goes to every ticked lead, what's empty stays each lead's own; audited", async () => {
  assert.equal((await call("/leads/batch/edit", { method: "POST", cookie: admin, body: { ids: [ids[0]], fields: {} } })).status, 400, "nothing picked");
  const r = await call("/leads/batch/edit", { method: "POST", cookie: admin, body: { ids: [ids[0], ids[1]], fields: { area: "الشيخ زايد", type: "Resale", budget: "250000", kind: "broker" } } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body, { done: 2, failed: [] });
  const [a, b] = await Promise.all([ids[0], ids[1]].map((id) => prisma.lead.findUniqueOrThrow({ where: { id } })));
  for (const [l, n] of [[a!, 1], [b!, 2]] as const) {
    assert.equal(l.area, "الشيخ زايد");
    assert.equal(l.type, "Resale");
    assert.equal(l.kind, "BROKER");
    assert.equal(l.budget?.toFixed(2), "250000.00");
    // untouched: each lead's own
    assert.equal(l.space, 100 * n);
    assert.equal(l.note, `ملاحظة ${n}`);
    assert.deepEqual(l.phones, [phone(n)]);
  }
  assert.ok(await prisma.auditLog.findFirst({ where: { entity: "Lead", entityId: ids[0], action: "update" } }));
  // the salesperson may edit his own leads in bulk too
  assert.equal((await call("/leads/batch/edit", { method: "POST", cookie: sales, body: { ids: [ids[2]], fields: { space: 333 } } })).status, 200);
  assert.equal((await prisma.lead.findUniqueOrThrow({ where: { id: ids[2] } })).space, 333);
});

test("Bulk Edit: the Channel too, with its campaign; one not in the settings, a campaign of another channel, or a type alone is 400", async () => {
  const fb = await prisma.campaign.findFirst({ where: { channel: "Facebook", archivedAt: null }, select: { id: true } });
  const ig = await prisma.campaign.findFirst({ where: { channel: { not: "Facebook" }, archivedAt: null }, select: { id: true } });
  const edit = (fields: object) => call("/leads/batch/edit", { method: "POST", cookie: admin, body: { ids: [ids[0], ids[1]], fields } });
  assert.equal((await edit({ channel: "Pigeon post" })).status, 400);
  assert.equal((await edit({ channelType: "Reel" })).status, 400, "a type needs its channel");
  if (ig) assert.equal((await edit({ channel: "Facebook", campaignId: ig.id })).status, 400);
  const r = await edit({ channel: "Instagram" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body, { done: 2, failed: [] });
  const after = await prisma.lead.findMany({ where: { id: { in: [ids[0]!, ids[1]!] } }, select: { channel: true, campaignId: true, area: true } });
  assert.deepEqual(after.map((l) => l.channel), ["Instagram", "Instagram"]);
  assert.ok(after.every((l) => l.area === "الشيخ زايد"), "the rest stays");
  if (fb) {
    assert.equal((await edit({ channel: "Facebook", campaignId: fb.id })).status, 200);
    assert.equal((await prisma.lead.findUniqueOrThrow({ where: { id: ids[0] } })).campaignId, fb.id);
  }
  assert.ok(await prisma.leadActivity.findFirst({ where: { leadId: ids[0], text: { startsWith: "الـ Channel اتغيّر لـ" } } }));
});

test("«امسح» → the Trash: off the lists and the drawer; a Done Deal stays; only who may delete; audited", async () => {
  assert.equal((await call("/leads/batch/delete", { method: "POST", cookie: sales, body: { ids: [ids[0]] } })).status, 403);
  assert.equal((await call("/leads/trash", { cookie: sales })).status, 403);
  const r = await call("/leads/batch/delete", { method: "POST", cookie: admin, body: { ids: [ids[0], ids[1], ids[3]] } });
  assert.equal(r.status, 200);
  assert.equal(r.body.done, 2);
  assert.deepEqual(r.body.failed.map((f: { id: string }) => f.id), [ids[3]], "the Done Deal isn't deleted");
  assert.equal((await call(`/leads/${ids[0]}`, { cookie: admin })).status, 404, "gone from the drawer");
  const list = (await call(`/leads?q=${encodeURIComponent(P)}&pageSize=50`, { cookie: admin })).body as { items: { id: string }[] };
  assert.ok(!list.items.some((l) => l.id === ids[0] || l.id === ids[1]), "gone from the list");
  const trash = (await call("/leads/trash", { cookie: admin })).body as { id: string; code: string; deletedAt: string }[];
  assert.deepEqual(trash.filter((t) => ids.includes(t.id)).map((t) => t.code).sort(), [code(1), code(2)]);
  assert.ok(await prisma.auditLog.findFirst({ where: { entity: "Lead", entityId: ids[0], action: "delete" } }));
});

test("«رجّع»: back as it was; not while a live lead has its number", async () => {
  assert.equal((await call("/leads/trash/restore", { method: "POST", cookie: sales, body: { ids: [ids[0]] } })).status, 403);
  // a new lead took lead 2's number meanwhile
  await prisma.lead.create({ data: { code: code(9), name: `${P} جديد`, phones: [phone(2)], area: "التجمع الخامس", type: "Rent", channel: "Facebook", createdById: "e2e" } });
  const r = await call("/leads/trash/restore", { method: "POST", cookie: admin, body: { ids: [ids[0], ids[1]] } });
  assert.equal(r.status, 200);
  assert.equal(r.body.done, 1);
  assert.match(r.body.failed[0].error, new RegExp(code(9)));
  const back = await prisma.lead.findUniqueOrThrow({ where: { id: ids[0] } });
  assert.equal(back.archivedAt, null);
  assert.equal(back.area, "الشيخ زايد", "as it was");
  assert.equal((await call(`/leads/${ids[0]}`, { cookie: admin })).status, 200);
  assert.ok(await prisma.auditLog.findFirst({ where: { entity: "Lead", entityId: ids[0], action: "restore" } }));
  assert.equal((await call("/leads/trash/restore", { method: "POST", cookie: admin, body: { ids: [ids[0]] } })).body.failed.length, 1, "not in the Trash any more");
  // the admin's Logs tell both, in words
  const logs = ((await call(`/leads/${ids[0]}/logs`, { cookie: admin })).body as { text: string }[]).map((x) => x.text);
  assert.ok(logs.includes("الليد اتمسح (راح الـ Trash)") && logs.includes("الليد رجع من الـ Trash"), JSON.stringify(logs));
});
