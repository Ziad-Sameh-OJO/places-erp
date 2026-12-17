/**
 * client 14/12 «انسخ الكارت لـ رول / قسم / الكل»: Nancy copies one card's items to a whole department at once — a new
 * card for whoever has none, the items replaced for whoever has one; a salesperson can't. Two test people in a
 * department of their own, so nobody else's card is touched.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { call, session } from "./helpers.ts";

const stamp = Date.now(), dept = `E2E-Copy-${stamp}`;
let nancy: string, sales: string;
const temp = { users: [] as string[], emps: [] as string[] };
let source = "";

before(async () => {
  [nancy, sales] = await Promise.all(["nancy.eslam@places-egy.com", "ahmed.amr@places-egy.com"].map((e) => session(e)));
  for (const n of [1, 2]) {
    const u = await prisma.user.create({ data: { email: `e2e-copy-${stamp}-${n}@e2e.test`, status: "ACTIVE" } });
    temp.users.push(u.id);
    temp.emps.push((await prisma.employee.create({ data: { userId: u.id, name: `موظف تجربة ${n}`, jobTitle: "QA", department: dept, salary: 0 } })).id);
  }
  const q = await prisma.kpiQuarter.findFirstOrThrow({ where: { status: "open" }, orderBy: { id: "desc" } });
  // the source: a card of the first test person with two items; the second one already has a card with another item
  source = (await prisma.kpiCard.create({ data: { quarter: q.id, employeeId: temp.emps[0]!, items: { create: [
    { position: 1, title: "وحدات جديدة", weight: 60, targetText: "10", source: "system", method: "manual", direction: "at-least", goal: 10 },
    { position: 2, title: "رضا العملاء", weight: 40, targetText: "90%", source: "manual", method: "manual", direction: "at-least", goal: 90 },
  ] } } })).id;
  await prisma.kpiCard.create({ data: { quarter: q.id, employeeId: temp.emps[1]!, items: { create: [
    { position: 1, title: "قديم", weight: 100, targetText: "1", source: "manual", method: "manual", direction: "at-least", goal: 1 }] } } });
});

after(async () => {
  await prisma.kpiCard.deleteMany({ where: { employeeId: { in: temp.emps } } });
  await prisma.employee.deleteMany({ where: { id: { in: temp.emps } } });
  await prisma.user.deleteMany({ where: { id: { in: temp.users } } });
  await prisma.auditLog.deleteMany({ where: { module: "kpis", entityId: source } });
  await prisma.$disconnect();
});

test("client 14/12: a salesperson can't copy a card to a department", async () => {
  assert.equal((await call(`/kpis/cards/${source}/copy-many`, { method: "POST", cookie: sales, body: { to: "department", key: dept } })).status, 403);
});

test("client 14/12: Nancy copies the card's items to the whole department at once, audited", async () => {
  const card = (await call(`/kpis/cards/${source}`, { cookie: nancy })).body;
  assert.ok(card.options.departments.includes(dept));
  assert.equal((await call(`/kpis/cards/${source}/copy-many`, { method: "POST", cookie: nancy, body: { to: "role" } })).status, 400); // a role needs its key
  const r = await call(`/kpis/cards/${source}/copy-many`, { method: "POST", cookie: nancy, body: { to: "department", key: dept } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(r.body, { created: 0, replaced: 1 }); // the source's own person is skipped
  const other = await prisma.kpiCard.findFirstOrThrow({ where: { employeeId: temp.emps[1]! }, include: { items: { orderBy: { position: "asc" } } } });
  assert.deepEqual(other.items.map((i) => [i.title, i.weight]), [["وحدات جديدة", 60], ["رضا العملاء", 40]]);
  assert.ok(await prisma.auditLog.findFirst({ where: { module: "kpis", entityId: source, action: "update" } }));
});
