/**
 * Client 17/12 «تحليل الموظفين»: a reports head lists the people and opens a salesperson — attendance, tickets,
 * tasks, his leads and target, month by month; a salesperson without «التقارير والتارجت» gets 403; a TL's analysis
 * carries his team. Read only: nothing is created.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { call, session } from "./helpers.ts";

let admin: string, sales: string, salesId: string, tlId: string | null;
before(async () => {
  [admin, sales] = await Promise.all(["ahmed.eslam@places-egy.com", "mohamed.mohsen@places-egy.com"].map((e) => session(e)));
  const e = await prisma.employee.findFirstOrThrow({ where: { user: { email: "anasharirah@places-egy.com" } }, select: { id: true, teamLeaderId: true } });
  [salesId, tlId] = [e.id, e.teamLeaderId];
});
after(async () => { await prisma.$disconnect(); });

test("a reports head analyses a salesperson over a period; a salesperson can't", async () => {
  const list = await call("/reports/people", { cookie: admin });
  assert.equal(list.status, 200);
  assert.ok(list.body.some((p: { id: string }) => p.id === salesId));
  const r = await call(`/reports/people/${salesId}?from=2026-10-01&to=2026-12-17`, { cookie: admin });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const a = r.body;
  assert.equal(a.person.sales, true);
  assert.deepEqual(a.months.map((m: { month: string }) => m.month), ["2026-10", "2026-11", "2026-12"]);
  assert.ok(a.sales && Array.isArray(a.sales.leadsNow));
  for (const k of ["absent", "late", "days"]) assert.equal(typeof a.attendance[k], "number");
  for (const k of ["handled", "opened", "open"]) assert.equal(typeof a.tickets[k], "number");
  assert.equal(typeof a.tasks.assigned, "number");
  // the default period: the last six months up to today
  assert.equal((await call(`/reports/people/${salesId}`, { cookie: admin })).body.months.length, 6);
  assert.equal((await call("/reports/people", { cookie: sales })).status, 403);
  assert.equal((await call(`/reports/people/${salesId}`, { cookie: sales })).status, 403);
  assert.equal((await call("/reports/people/nobody-here", { cookie: admin })).status, 404);
  if (tlId) {
    const tl = (await call(`/reports/people/${tlId}`, { cookie: admin })).body;
    assert.ok(tl.team && tl.team.members.some((m: { id: string }) => m.id === salesId));
  }
});
