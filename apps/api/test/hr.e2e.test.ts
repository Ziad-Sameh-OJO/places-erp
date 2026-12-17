/**
 * 7.1 · the employee file (M-05 3.1): HR (Basant) reads and edits salary, target, scheme, part-time and its deductions,
 * per-person tiers and a fixed schedule; every change is audited with old and new values (Q50). The Super Admin views
 * but can't edit HR data (Q49). A Team Leader sees only his team; sales get 403.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { call, session } from "./helpers.ts";

let basant: string, admin: string, tl: string, sales: string;
// the file edits its own employee: a seeded one (Mokhtar) is the one payroll.e2e pays, and putting his file back
// here undid payroll's salary in the middle of its run
let target: { id: string; userId: string };
const START = new Date();
const NAME = `E2E ملف موظف ${START.getTime()}`;

before(async () => {
  const adminEmail = (await prisma.user.findFirstOrThrow({ where: { roles: { some: { role: { key: "admin" } } } }, select: { email: true } })).email;
  [basant, admin, tl, sales] = await Promise.all(["hr.manager@places-egy.com", adminEmail, "mahmoud.ali@places-egy.com", "mohamed.mohsen@places-egy.com"].map((e) => session(e)));
  // in no team, like Mokhtar (Accounts): the TL doesn't see him. INVITED: HR lists him, payroll (active only) doesn't
  // pay him while the salary below is set
  const u = await prisma.user.create({ data: { email: `e2e-hr-${START.getTime()}@hr.test`, status: "INVITED", employee: { create: { name: NAME, jobTitle: "Accountant", department: "Accounts", salary: 0 } } }, include: { employee: true } });
  target = { id: u.employee!.id, userId: u.id };
});
after(async () => {
  if (target) {
    await prisma.attendanceDay.deleteMany({ where: { employeeId: target.id } });
    await prisma.excuseRequest.deleteMany({ where: { employeeId: target.id } });
    await prisma.auditLog.deleteMany({ where: { entity: "Employee", entityId: target.id } });
    await prisma.employee.deleteMany({ where: { id: target.id } });
    await prisma.user.deleteMany({ where: { id: target.userId } });
  }
  await prisma.$disconnect();
});

test("HR lists everyone, a TL only his team, sales 403 (M-09 2.7 scope)", async () => {
  const all = (await call("/hr/employees", { cookie: basant })).body;
  assert.ok(all.items.length > 20);
  assert.ok(all.departments.length > 3);
  const team = (await call("/hr/employees", { cookie: tl })).body;
  assert.ok(team.items.length >= 1 && team.items.length < all.items.length);
  assert.equal((await call("/hr/employees", { cookie: sales })).status, 403);
  // a TL asking for someone outside his team gets nothing (not his own first team member), and a filter can't widen the scope
  assert.equal((await call(`/hr/employees/${target.id}`, { cookie: tl })).status, 404);
  assert.ok((await call("/hr/employees?department=HR", { cookie: tl })).body.items.every((e: { id: string }) => team.items.some((t: { id: string }) => t.id === e.id)));
  assert.ok((await call(`/hr/employees?q=${encodeURIComponent(NAME)}`, { cookie: basant })).body.items.some((e: { id: string }) => e.id === target.id));
});

test("HR edits the file: salary, part-time without deductions, custom tiers, a fixed schedule; audited old → new", async () => {
  const body = { salary: "12500", target: "0", commissionPct: 0, partTime: true, partTimeDeductions: false, deductionTiers: { quarterFrom: 31, halfFrom: 61, dayFrom: 121 }, fixedSchedule: "الاتنين والخميس 17:00–19:00", leaveBalance: 21 };
  const r = await call(`/hr/employees/${target.id}`, { method: "PATCH", cookie: basant, body });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.salary, "12500.00");
  assert.equal(r.body.partTime, true);
  assert.deepEqual(r.body.deductionTiers, { quarterFrom: 31, halfFrom: 61, dayFrom: 121 });
  const file = (await call(`/hr/employees/${target.id}`, { cookie: basant })).body;
  assert.equal(file.fixedSchedule, "الاتنين والخميس 17:00–19:00");
  const log = await prisma.auditLog.findFirst({ where: { entity: "Employee", entityId: target.id, action: "update", at: { gte: START } }, orderBy: { at: "desc" } });
  assert.ok(log);
  assert.equal((log.after as { salary: string }).salary, "12500.00");
  // back to the company tiers
  const back = await call(`/hr/employees/${target.id}`, { method: "PATCH", cookie: basant, body: { salary: "12500", deductionTiers: null } });
  assert.equal(back.body.deductionTiers, null);
});

test("refusals: tiers out of order, a negative salary; the Super Admin and a TL can't edit (Q49)", async () => {
  assert.equal((await call(`/hr/employees/${target.id}`, { method: "PATCH", cookie: basant, body: { salary: "1000", deductionTiers: { quarterFrom: 40, halfFrom: 30, dayFrom: 60 } } })).status, 400);
  assert.equal((await call(`/hr/employees/${target.id}`, { method: "PATCH", cookie: basant, body: { salary: "-5" } })).status, 400);
  assert.equal((await call(`/hr/employees/${target.id}`, { cookie: admin })).status, 200); // views
  assert.equal((await call(`/hr/employees/${target.id}`, { method: "PATCH", cookie: admin, body: { salary: "1" } })).status, 403);
  assert.equal((await call(`/hr/employees/${target.id}`, { method: "PATCH", cookie: tl, body: { salary: "1" } })).status, 403);
  // client 14/12 (Ahmed Ashraf): the accountant edits the employee file too — salary, target, commission, joining date
  const acc = await session("ahmed.ashraf@places-egy.com");
  const byAcc = await call(`/hr/employees/${target.id}`, { method: "PATCH", cookie: acc, body: { salary: "12500", target: "300000", commissionPct: 5, joinedAt: "2025-03-01" } });
  assert.equal(byAcc.status, 200, JSON.stringify(byAcc.body));
  assert.deepEqual([byAcc.body.target, byAcc.body.commissionPct, byAcc.body.joinedAt], ["300000.00", "5.00", "2025-03-01"]);
  assert.equal((await call(`/hr/employees/${target.id}`, { method: "PATCH", cookie: acc, body: { salary: "12500", target: "0", commissionPct: 0, joinedAt: null } })).status, 200);
  assert.equal((await call(`/hr/employees/${target.id}`, { method: "PATCH", cookie: sales, body: { salary: "1" } })).status, 403);
});

test("7.16 · the file's month: late minutes, deduction days, the Excuses that count (red from 3), annual leave left, the advance", async () => {
  const month = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" }).slice(0, 7);
  const day = (d: string) => new Date(`${month}-${d}T00:00:00Z`);
  await prisma.attendanceDay.createMany({ data: [
    { employeeId: target.id, day: day("02"), lateMinutes: 20, deduction: 0.25, source: "sheet" },
    { employeeId: target.id, day: day("03"), lateMinutes: 7, deduction: 0, source: "sheet" },
    { employeeId: target.id, day: new Date("2026-01-05T00:00:00Z"), lateMinutes: 90, deduction: 1, source: "sheet" }, // another month
  ] });
  await prisma.excuseRequest.createMany({ data: ["confirmed", "approved_tl", "pending_tl", "rejected"].map((status, i) => ({ employeeId: target.id, day: day(`0${i + 4}`), reason: "e2e", number: i + 1, status, createdById: "e2e" })) });
  const r = await call(`/hr/employees/${target.id}`, { cookie: basant });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.month, { lateMinutes: 27, deductionDays: 0.25, excuses: 3, leaveLeft: r.body.leaveBalance, leaveTotal: r.body.leaveBalance, advance: "0.00" });
  assert.equal((await call(`/hr/employees/${target.id}`, { cookie: sales })).status, 403);
});
