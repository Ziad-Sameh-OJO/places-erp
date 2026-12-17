/**
 * 7.11 · the ideal employee and the team fund (M-05, client sheet 28/10): HR (Basant) sees every team, its winner and the
 * fund; a salesperson can't. Any penalty this month (HR, 15 Nov: pending too, not rejected) rules a person out and puts
 * them at the bottom of the team. The client's example
 * (team of 5, 3,000) is in packages/domain/test/people.test.ts.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { call, session } from "./helpers.ts";

const P = `e2e-ideal-${Date.now()}`;
let basant: string, sales: string, youssef: { id: string };

before(async () => {
  [basant, sales] = await Promise.all(["hr.manager@places-egy.com", "mohamed.mohsen@places-egy.com"].map((e) => session(e)));
  youssef = await prisma.employee.findFirstOrThrow({ where: { user: { email: "youssef.safwat@places-egy.com" } }, select: { id: true } });
});
after(async () => {
  await prisma.penalty.deleteMany({ where: { text: P } });
  await prisma.$disconnect();
});

test("7.11 · HR sees each team's ideal employee and fund; a penalty (even pending) rules one out, at the bottom; sales 403", async () => {
  assert.equal((await call("/hr/ideal", { cookie: sales })).status, 403);
  const admin = (await prisma.user.findFirstOrThrow({ where: { email: "hr.manager@places-egy.com" } })).id;
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
  await prisma.penalty.create({ data: { employeeId: youssef.id, day: new Date(`${today}T00:00:00Z`), text: P, byUserId: admin, status: "pending" } });
  const r = await call("/hr/ideal", { cookie: basant });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.month, today.slice(0, 7));
  assert.ok(r.body.teams.length >= 1);
  const team = r.body.teams.find((t: { rows: { employeeId: string }[] }) => t.rows.some((x) => x.employeeId === youssef.id));
  assert.ok(team, "Youssef's sales team is listed");
  assert.equal(team.rows.find((x: { employeeId: string }) => x.employeeId === youssef.id).status, "penalty");
  // below everyone without a penalty (others may have one from files running at the same time)
  const at = team.rows.findIndex((x: { employeeId: string }) => x.employeeId === youssef.id);
  assert.ok(team.rows.slice(at).every((x: { status: string | null }) => x.status === "penalty"));
  assert.notEqual(team.winner?.employeeId, youssef.id);
  assert.match(team.fund, /^\d+\.\d{2}$/);
});

test("«الموظف المثالي» by KPIs: sales and Team Leaders apart, highest first, the top marked ideal; sales 403", async () => {
  assert.equal((await call("/hr/ideal-kpi", { cookie: sales })).status, 403);
  const r = await call("/hr/ideal-kpi", { cookie: basant });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  type Row = { employeeId: string; score: number | null; rank: number | null; ideal: boolean };
  const { sales: s, teamLeaders: tl } = r.body as { sales: Row[]; teamLeaders: Row[] };
  assert.ok(s.some((x) => x.employeeId === youssef.id), "a salesperson is in the sales list");
  assert.ok(tl.length >= 1 && !tl.some((x) => s.some((y) => y.employeeId === x.employeeId)), "Team Leaders are listed apart");
  for (const rows of [s, tl]) {
    const scored = rows.filter((x) => x.score !== null);
    assert.deepEqual(scored.map((x) => x.score), [...scored.map((x) => x.score!)].sort((a, b) => b - a), "highest first");
    const top = scored[0]?.score ?? 0;
    assert.ok(rows.every((x) => x.ideal === (top > 0 && x.score === top)), "only the highest is ideal");
  }
});
