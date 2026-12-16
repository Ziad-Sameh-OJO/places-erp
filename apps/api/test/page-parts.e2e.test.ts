/**
 * Client 16/12 (Nancy) «كل حاجة متفصلة»: every tab, section and button of a page is a permission of its own. Runs on
 * its own role (a copy of Sales) and account, so the shared roles other files use are never touched.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { call, lastMail, mark, session, tokenIn } from "./helpers.ts";

const stamp = Date.now();
const email = `e2e-parts-${stamp}@places.test`;
const PASSWORD = "PartsPass12345";
let nancy: string, admin: string, sales: string, me: string, roleKey: string, userId: string;

mark(String(stamp), "E2E أجزاء");
before(async () => {
  [nancy, admin, sales] = await Promise.all([session("nancy.islam@places.com"), session("ahmed.islam@places.com"), session("m.mohsen@places.com")]);
  const role = await call("/access/roles", { method: "POST", cookie: nancy, body: { label: `E2E أجزاء ${stamp}`, tier: "Executive Staff", scope: "own", copyFrom: "sales" } });
  assert.equal(role.status, 201, JSON.stringify(role.body));
  roleKey = (role.body as { key: string }).key;
  const tl = await prisma.employee.findFirstOrThrow({ where: { name: "Mahmoud Ali" } });
  const since = Date.now();
  const made = await call("/access/users", { method: "POST", cookie: nancy, body: { name: `E2E أجزاء ${stamp}`, email, department: "المبيعات", role: roleKey, extraRoles: [], teamLeaderId: tl.id } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  userId = (made.body as { id: string }).id;
  assert.equal((await call("/auth/activate", { method: "POST", body: { token: tokenIn(lastMail(email, since).text), password: PASSWORD } })).status, 204);
  me = await session(email, PASSWORD);
});

after(async () => {
  const users = (await prisma.user.findMany({ where: { email: { endsWith: `${stamp}@places.test` } }, select: { id: true } })).map((u) => u.id);
  await prisma.notification.deleteMany({ where: { userId: { in: users } } });
  await prisma.employee.deleteMany({ where: { userId: { in: users } } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await prisma.role.deleteMany({ where: { key: roleKey } });
  await prisma.$disconnect();
});

const myParts = async (m: string) => ((await call("/auth/me", { cookie: me })).body as { parts: Record<string, string[]> }).parts[m] ?? [];

test("a copy of a role starts with what the role opens: every part of its actions, nothing else", async () => {
  const leads = await myParts("leads");
  assert.ok(leads.includes("tabLeads") && leads.includes("btnEditData"), leads.join());
  assert.ok(!leads.includes("tabTrash")); // Sales can't delete leads
  assert.deepEqual(await myParts("access"), []); // nor open «الصلاحيات»
});

test("only who edits permissions changes parts; the Super Admin's role is the Super Admin's", async () => {
  assert.equal((await call(`/access/roles/${roleKey}/parts`, { method: "PUT", cookie: sales, body: { module: "leads", parts: { tabBrokers: false } } })).status, 403);
  assert.equal((await call(`/access/roles/admin/parts`, { method: "PUT", cookie: nancy, body: { module: "leads", parts: { tabBrokers: false } } })).status, 403);
  assert.equal((await call(`/access/roles/${roleKey}/parts`, { method: "PUT", cookie: nancy, body: { module: "leads", parts: { noSuchPart: false } } })).status, 400);
});

test("nobody closes their own way into «الصلاحيات»", async () => {
  const r = await call(`/access/roles/admin/parts`, { method: "PUT", cookie: admin, body: { module: "access", parts: { tabRoles: false } } });
  assert.equal(r.status, 403, JSON.stringify(r.body));
  assert.equal(await prisma.rolePartRule.count({ where: { role: { key: "admin" } } }), 0); // rolled back
});

test("a closed part leaves the role; its siblings stay; it's audited", async () => {
  assert.equal((await call(`/access/roles/${roleKey}/parts`, { method: "PUT", cookie: nancy, body: { module: "leads", parts: { tabBrokers: false } } })).status, 204);
  const view = (await call(`/access/roles/${roleKey}/parts`, { cookie: nancy })).body as { closed: Record<string, string[]> };
  assert.deepEqual(view.closed.leads, ["tabBrokers"]);
  const leads = await myParts("leads");
  assert.ok(!leads.includes("tabBrokers") && leads.includes("tabLeads"));
  const role = await prisma.role.findUniqueOrThrow({ where: { key: roleKey } });
  assert.ok(await prisma.auditLog.findFirst({ where: { entity: "Role", entityId: role.id, action: "parts" } }));
  // opened again
  assert.equal((await call(`/access/roles/${roleKey}/parts`, { method: "PUT", cookie: nancy, body: { module: "leads", parts: { tabBrokers: true } } })).status, 204);
  assert.ok((await myParts("leads")).includes("tabBrokers"));
});

test("a part switched on by name opens its page with that part alone, and the API holds the rest closed", async () => {
  assert.equal((await call(`/access/roles/${roleKey}/parts`, { method: "PUT", cookie: nancy, body: { module: "access", parts: { tabAudit: true } } })).status, 204);
  assert.deepEqual(await myParts("access"), ["tabAudit"]);
  assert.equal((await call("/access/audit", { cookie: me })).status, 200); // the page opened…
  assert.equal((await call(`/access/roles/${roleKey}/parts`, { cookie: me })).status, 403); // …but not its roles tab
});

test("one person's exception opens or closes a part over the role, and goes back", async () => {
  let r = await call(`/access/users/${userId}/parts`, { method: "PUT", cookie: nancy, body: { module: "access", parts: { tabRoles: true } } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual((r.body as { own: Record<string, Record<string, boolean>> }).own.access, { tabRoles: true });
  assert.ok((await myParts("access")).includes("tabRoles"));
  assert.equal((await call(`/access/roles/${roleKey}/parts`, { cookie: me })).status, 200);
  r = await call(`/access/users/${userId}/parts`, { method: "PUT", cookie: nancy, body: { module: "leads", parts: { tabLeads: false } } });
  assert.ok(!(await myParts("leads")).includes("tabLeads"));
  r = await call(`/access/users/${userId}/parts`, { method: "PUT", cookie: nancy, body: { module: "access", parts: { tabRoles: null } } });
  await call(`/access/users/${userId}/parts`, { method: "PUT", cookie: nancy, body: { module: "leads", parts: { tabLeads: null } } });
  assert.ok(!(await myParts("access")).includes("tabRoles"));
  assert.ok((await myParts("leads")).includes("tabLeads"));
  assert.equal((await call(`/access/users/${userId}/parts`, { method: "PUT", cookie: sales, body: { module: "leads", parts: { tabLeads: false } } })).status, 403);
});

test("opening a page by name for one person and taking it back leaves nothing behind", async () => {
  assert.equal((await call(`/access/users/${userId}/parts`, { method: "PUT", cookie: nancy, body: { module: "hr", parts: { tabLeaves: true } } })).status, 200);
  assert.deepEqual(await myParts("hr"), ["tabLeaves"]); // HR opened with «الإجازات» alone
  assert.equal((await call("/hr/attendance/day", { cookie: me })).status, 403);
  await call(`/access/users/${userId}/parts`, { method: "PUT", cookie: nancy, body: { module: "hr", parts: { tabLeaves: null } } });
  assert.equal((await call(`/access/users/${userId}/permissions`, { method: "PATCH", cookie: nancy, body: { hr: null } })).status, 200);
  assert.deepEqual(await myParts("hr"), []);
  assert.equal(await prisma.partOverride.count({ where: { userId } }), 0);
  assert.equal(await prisma.permissionOverride.count({ where: { userId } }), 0);
});

test("a role losing an action loses its closed parts on it: switched on again, all of them open", async () => {
  const role = await prisma.role.findUniqueOrThrow({ where: { key: roleKey } });
  assert.equal((await call(`/access/roles/${roleKey}/parts`, { method: "PUT", cookie: nancy, body: { module: "leads", parts: { btnEditData: false } } })).status, 204);
  const leads = (await prisma.rolePermission.findUniqueOrThrow({ where: { roleId_module: { roleId: role.id, module: "leads" } } })).actions;
  await call(`/access/roles/${roleKey}/permissions`, { method: "PATCH", cookie: nancy, body: { leads: leads.filter((a) => a !== "edit") } });
  assert.equal(await prisma.rolePartRule.count({ where: { roleId: role.id, module: "leads", part: "btnEditData" } }), 0);
  await call(`/access/roles/${roleKey}/permissions`, { method: "PATCH", cookie: nancy, body: { leads } });
  assert.ok((await myParts("leads")).includes("btnEditData"));
});
