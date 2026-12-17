/**
 * Client 2/12 · the lead drawer's buttons against the real API: the lead's optional e-mail (create, edit audited, a
 * bad one refused, hidden with the mobiles by M-09), «اتصل» logging the call the counts read, and «أرشفة» asking
 * where — Draft Admin or Taken back — the lead then leaves its salesperson for that tab. Ahmed Islam = Super Admin,
 * Ahmed Younes = sales. Its own role for the hidden mobiles, so the seeded roles stay as they are.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { hash } from "@node-rs/argon2";
import { prisma } from "@places/db";
import { PW, call, session } from "./helpers.ts";

const stamp = Date.now();
const P = `E2E ${stamp} CONTACT`;
const KEY = `e2e-contact-${stamp}`;
const phone = (n: number) => `012${String(stamp).slice(-7)}${n}`;
let admin: string, younes: string, viewer: string, roleId: string, userId: string, younesId: string;

before(async () => {
  [admin, younes] = await Promise.all(["ahmed.eslam@places-egy.com", "ahmed.younis@places-egy.com"].map((e) => session(e)));
  younesId = (await prisma.employee.findFirstOrThrow({ where: { user: { email: "ahmed.younis@places-egy.com" } } })).id;
  // sees the leads, creates none: its mobiles can be hidden (a role that creates must type them)
  roleId = (await prisma.role.create({ data: { key: KEY, label: `E2E contact ${stamp}`, tier: "Executive Staff", scope: "ALL", permissions: { create: [{ module: "leads", actions: ["view", "export"] }] } } })).id;
  const email = `contact-${stamp}@places.test`;
  userId = (await prisma.user.create({ data: { email, status: "ACTIVE", passwordHash: await hash(PW), roles: { create: [{ roleId, primary: true }] } } })).id;
  viewer = await session(email);
});

after(async () => {
  const leads = (await prisma.lead.findMany({ where: { name: { startsWith: P } }, select: { id: true } })).map((l) => l.id);
  await prisma.auditLog.deleteMany({ where: { OR: [{ entityId: { in: [roleId, ...leads] } }, { userId }, ...leads.map((id) => ({ after: { path: ["leadId"], equals: id } }))] } });
  await prisma.lead.deleteMany({ where: { id: { in: leads } } });
  await prisma.notification.deleteMany({ where: { text: { contains: P } } });
  await prisma.session.deleteMany({ where: { userId } });
  await prisma.user.deleteMany({ where: { id: userId } });
  await prisma.role.deleteMany({ where: { id: roleId } });
  await prisma.$disconnect();
});

const newLead = (over: object) => call("/leads", { method: "POST", cookie: admin, body: { name: `${P} عميل`, phones: [phone(1)], area: "التجمع الخامس", type: "Rent", channel: "Facebook", assignToId: younesId, ...over } });
let leadId: string;

test("a lead takes an optional e-mail; a bad one is refused (400)", async () => {
  assert.equal((await newLead({ email: "not-an-email" })).status, 400);
  const r = await newLead({ email: " Client@Example.COM " });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  leadId = r.body.id;
  assert.equal((await call(`/leads/${leadId}`, { cookie: admin })).body.email, "client@example.com");
});

test("«تعديل البيانات» changes the e-mail, audited old → new; empty clears it", async () => {
  const edit = (email?: string) => call(`/leads/${leadId}`, { method: "PUT", cookie: admin, body: { name: `${P} عميل`, kind: "client", phones: [phone(1)], area: "التجمع الخامس", type: "Rent", ...(email !== undefined ? { email } : {}) } });
  assert.equal((await edit("nope@")).status, 400);
  const r = await edit("new@example.com");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.email, "new@example.com");
  const audit = await prisma.auditLog.findFirstOrThrow({ where: { entity: "Lead", entityId: leadId, action: "update" } });
  assert.deepEqual([(audit.before as { email: string }).email, (audit.after as { email: string }).email], ["client@example.com", "new@example.com"]);
  assert.equal((await edit()).body.email, null);
  assert.equal((await edit("new@example.com")).body.email, "new@example.com");
});

test("«اتصل» logs the call on the same endpoint: the person's calls count goes up", async () => {
  const before = (await call("/leads/calls/mine", { cookie: younes })).body.count as number;
  const r = await call(`/leads/${leadId}/calls`, { method: "POST", cookie: younes });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal((await call("/leads/calls/mine", { cookie: younes })).body.count, before + 1);
});

test("M-09: a role whose mobiles are hidden doesn't get the e-mail either", async () => {
  assert.equal((await call(`/leads/${leadId}`, { cookie: viewer })).body.email, "new@example.com");
  assert.equal((await call(`/access/roles/${KEY}/fields`, { method: "PUT", cookie: admin, body: { module: "leads", rules: { phones: "hide" } } })).status, 204);
  const d = (await call(`/leads/${leadId}`, { cookie: viewer })).body;
  assert.deepEqual([d.phones, d.email], [[], null]);
});

test("«أرشفة» asks where: Draft Admin or Taken back — the lead leaves the salesperson for that tab; sales can't", async () => {
  const mk = async (n: number) => (await prisma.lead.create({ data: { code: `L-CT${stamp}${n}`, name: `${P} أرشفة ${n}`, phones: [phone(n)], area: "التجمع الخامس", type: "Rent",
    channel: "Facebook", assignedToId: younesId, assignedAt: new Date(), createdById: "e2e", stage: "INTERESTED" } })).id;
  const toAdmin = await mk(5), toDraft = await mk(6);
  const archive = (id: string, cookie: string, body?: object) => call(`/leads/${id}/archive`, { method: "POST", cookie, body });
  assert.equal((await archive(toAdmin, younes, { to: "admin" })).status, 403);
  assert.equal((await archive(toAdmin, admin)).status, 400); // no choice, nothing moves
  assert.equal((await archive(toAdmin, admin, { to: "elsewhere" })).status, 400);
  assert.equal((await archive(toAdmin, admin, { to: "admin" })).status, 200);
  assert.equal((await archive(toDraft, admin, { to: "draft" })).status, 200);
  assert.equal((await archive(toDraft, admin, { to: "admin" })).status, 409); // once
  const tab = async (kind: string) => ((await call(`/leads/drafts?kind=${kind}`, { cookie: admin })).body as { lead: { id: string } }[]).map((r) => r.lead.id);
  const [admins, drafts] = [await tab("admin"), await tab("draft")];
  assert.ok(admins.includes(toAdmin) && !admins.includes(toDraft));
  assert.ok(drafts.includes(toDraft) && !drafts.includes(toAdmin));
  const mine = (await call(`/leads?pageSize=100&q=${encodeURIComponent(P)}`, { cookie: younes })).body.items.map((l: { id: string }) => l.id);
  assert.ok(!mine.includes(toAdmin) && !mine.includes(toDraft));
  const audit = await prisma.auditLog.findFirstOrThrow({ where: { entity: "Lead", entityId: toAdmin, action: "to-draft" } });
  assert.deepEqual(audit.after, { assignedToId: null, draft: "admin" });
  assert.equal((await prisma.leadDraft.findFirstOrThrow({ where: { leadId: toDraft } })).fromId, younesId);
});
