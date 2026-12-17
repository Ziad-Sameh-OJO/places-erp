/**
 * 11.8 · a closed month's target (client 29/11 «لا، المدير فقط»): the managers (Super Admin, Office Manager) change it at
 * once, audited with before/after; someone else who may edit targets is refused (one target) or skipped (the plan); a
 * TL has no target edit at all. The value is written back as it was (no booking moves); deals/visits are put back in `after`.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { hash } from "@node-rs/argon2";
import { prisma } from "@places/db";
import { localDate } from "@places/domain";
import type { TargetPlan, TargetPlanResult } from "@places/contracts";
import { PW, call, session } from "./helpers.ts";

const stamp = Date.now();
const since = new Date();
const today = localDate(new Date());
const [ty, tm] = today.split("-").map(Number) as [number, number];
const month = tm === 1 ? `${ty - 1}-12` : `${ty}-${String(tm - 1).padStart(2, "0")}`; // last month: closed
let nancy: string, tl: string, editor: string, empId = "", roleId = "", userId = "";
let was = { value: "0.00", deals: 0, visits: 0, existed: false };

before(async () => {
  [nancy, tl] = await Promise.all(["nancy.eslam@places-egy.com", "abdelrhman.younes@places-egy.com"].map((e) => session(e)));
  const e = await prisma.employee.findFirstOrThrow({ where: { user: { email: "mohamed.mohsen@places-egy.com" } }, select: { id: true, target: true } });
  empId = e.id;
  const t = await prisma.salesTarget.findUnique({ where: { employeeId_month: { employeeId: empId, month } } });
  was = t ? { value: t.value.toFixed(2), deals: t.deals, visits: t.visits, existed: true } : { value: e.target.toFixed(2), deals: 0, visits: 0, existed: false };
  // someone listed for the reports who may edit targets, but isn't a manager
  roleId = (await prisma.role.create({ data: { key: `e2e-tgt-${stamp}`, label: `E2E targets ${stamp}`, tier: "Executive Staff", scope: "ALL", permissions: { create: [
    { module: "reports", actions: ["view", "edit"] },
  ] } } })).id;
  const email = `tgt-${stamp}@places.test`;
  userId = (await prisma.user.create({ data: { email, status: "ACTIVE", passwordHash: await hash(PW), roles: { create: [{ roleId, primary: true }] } } })).id;
  await prisma.reportsAccess.create({ data: { userId, grantedById: userId } });
  editor = await session(email);
});

after(async () => {
  if (was.existed) await prisma.salesTarget.update({ where: { employeeId_month: { employeeId: empId, month } }, data: { value: was.value, deals: was.deals, visits: was.visits } });
  else await prisma.salesTarget.deleteMany({ where: { employeeId: empId, month } });
  await prisma.auditLog.deleteMany({ where: { at: { gte: since }, OR: [{ entity: "SalesTarget", entityId: `${empId}:${month}` }, { userId }] } });
  await prisma.session.deleteMany({ where: { userId } });
  await prisma.reportsAccess.deleteMany({ where: { userId } });
  await prisma.userRole.deleteMany({ where: { userId } });
  await prisma.user.deleteMany({ where: { id: userId } });
  await prisma.rolePermission.deleteMany({ where: { roleId } });
  await prisma.role.deleteMany({ where: { id: roleId } });
  await prisma.$disconnect();
});

test("the Office Manager changes last month's target at once, audited; a TL can't; another editor is refused", async () => {
  const body = { employeeId: empId, month, value: was.value, deals: was.deals + 1, visits: was.visits };
  assert.equal((await call("/reports/targets", { method: "PUT", cookie: tl, body })).status, 403);
  const no = await call("/reports/targets", { method: "PUT", cookie: editor, body });
  assert.equal(no.status, 409, JSON.stringify(no.body));
  assert.equal(no.body.error, "الشهر ده خلص · مفيش تعديل");
  const ok = await call("/reports/targets", { method: "PUT", cookie: nancy, body });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.pending, false); // no approval step for the managers
  const t = await prisma.salesTarget.findUniqueOrThrow({ where: { employeeId_month: { employeeId: empId, month } } });
  assert.deepEqual([t.value.toFixed(2), t.deals, t.pending], [was.value, was.deals + 1, null]);
  const line = await prisma.auditLog.findFirstOrThrow({ where: { entity: "SalesTarget", entityId: `${empId}:${month}`, at: { gte: since } }, orderBy: { at: "desc" } });
  assert.equal((line.after as { deals: number }).deals, was.deals + 1);
  if (was.existed) assert.equal((line.before as { deals: number }).deals, was.deals);
});

test("the plan: a closed month is editable for the managers only; another editor's cell is skipped", async () => {
  const year = Number(month.slice(0, 4));
  const mine = (await call(`/reports/targets/plan?year=${year}`, { cookie: nancy })).body as TargetPlan;
  assert.equal(mine.months.find((m) => m.month === month)?.lock, "closed");
  assert.equal(mine.can.closed, true);
  assert.equal(((await call(`/reports/targets/plan?year=${year}`, { cookie: editor })).body as TargetPlan).can.closed, false);
  const cells = [{ employeeId: empId, month, amount: String(was.visits + 2) }];
  const skipped = await call("/reports/targets/plan", { method: "PUT", cookie: editor, body: { metric: "visits", cells } });
  assert.deepEqual(skipped.body as TargetPlanResult, { saved: 0, pending: 0, skipped: 1 });
  const saved = await call("/reports/targets/plan", { method: "PUT", cookie: nancy, body: { metric: "visits", cells } });
  assert.deepEqual(saved.body as TargetPlanResult, { saved: 1, pending: 0, skipped: 0 });
  assert.equal((await prisma.salesTarget.findUniqueOrThrow({ where: { employeeId_month: { employeeId: empId, month } } })).visits, was.visits + 2);
});
