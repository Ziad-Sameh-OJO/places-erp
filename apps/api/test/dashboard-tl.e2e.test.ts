/**
 * client 2/12 «داشبورد التيم ليدر» end-to-end: a Team Leader opens on his own team's dashboard — his team's leads,
 * deals and collections only (another team's never appear), his team's attendance, «محتاج انتباهك» with the 24-hour idle
 * leads — and approves his member's request right from it; another TL can't decide it. The dashboard is a choice the
 * admin makes per person (audited); a salesperson can neither make it nor open a TL's page by default.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import type { DashboardLayoutView, MyDashLayout, TlDashboard } from "@places/contracts";
import { TL_CARDS } from "@places/domain";
import { call, cleanLeaveNotices, mark, session } from "./helpers.ts";

const T = `TLD${Date.now().toString(36)}`;
const TL_A = "moustafa.ezzat@places-egy.com", TL_B = "mahmoud.ali@places-egy.com", ADMIN = "ahmed.eslam@places-egy.com", SALES = "anasharirah@places-egy.com";
const STARTED = new Date();
let tlA: string, tlB: string, admin: string, sales: string;
let memberA: string, memberB: string, salesUserId: string, salesDashboard: string | null, tlDashboards: { id: string; dashboard: string | null }[] = [];
const farmingIds: string[] = [], leadIds: string[] = [], dealIds: string[] = [], contractIds: string[] = [], unitIds: string[] = [];
let leaveId: string;
const cairoDay = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(d);

/** A team's lead nobody touched for 2 days, and a deal its member is on with an installment due today. */
async function teamData(employeeId: string, createdById: string, tag: string) {
  const twoDays = new Date(Date.now() - 2 * 86_400_000);
  leadIds.push((await prisma.lead.create({ data: {
    code: `L-${T}${tag}`, name: `${T} ${tag} عميل`, phones: [], area: "التجمع", type: "Rent", channel: "Facebook", stage: "INTERESTED",
    assignedToId: employeeId, assignedAt: twoDays, createdAt: twoDays, createdById,
  } })).id);
  // a Showing the member made just now, and a Farming he did
  const byUserId = (await prisma.employee.findUniqueOrThrow({ where: { id: employeeId }, select: { userId: true } })).userId!;
  await prisma.leadVisit.create({ data: { leadId: leadIds.at(-1)!, kind: "visit", at: new Date(), byUserId } });
  farmingIds.push((await prisma.salesActivity.create({ data: { employeeId, kind: "Farming", status: "done", at: new Date(), place: `${T} ${tag} مكان` } })).id);
  const unit = (await prisma.unit.create({ data: { code: `U-${T}${tag}`, type: "Rent", project: `مشروع ${T}`, area: "التجمع الخامس", space: 100, condition: "Finished", agentId: employeeId } })).id;
  unitIds.push(unit);
  const deal = (await prisma.deal.create({ data: {
    code: `D-${T}${tag}`, unitId: unit, type: "Rent", space: 100, location: "التجمع", company: `${T} ${tag} شركة`, source: "Facebook", status: "APPROVED",
    commissionOwner: "1000", commissionClient: "1000", closedAt: new Date(), createdById, participants: { create: { employeeId, side: "BUYER" } },
  } })).id;
  dealIds.push(deal);
  contractIds.push((await prisma.contract.create({ data: {
    code: `C-${T}${tag}`, dealId: deal, startsOn: new Date("2020-01-01T00:00:00Z"), endsOn: new Date(Date.now() + 365 * 86_400_000), value: "12000", createdById,
    installments: { create: [{ dueOn: new Date(`${cairoDay()}T00:00:00Z`), amount: "1000" }] },
  } })).id);
}

before(async () => {
  mark(T);
  [tlA, tlB, admin, sales] = await Promise.all([TL_A, TL_B, ADMIN, SALES].map((e) => session(e)));
  const users = await prisma.user.findMany({ where: { email: { in: [TL_A, TL_B, SALES, ADMIN] } }, select: { id: true, email: true, dashboard: true, employee: { select: { id: true } } } });
  const by = (e: string) => users.find((u) => u.email === e)!;
  // the TLs open on their role's default (a TL's: his team's) for this run; their saved choice comes back after
  tlDashboards = [by(TL_A), by(TL_B)].map((u) => ({ id: u.id, dashboard: u.dashboard }));
  await prisma.user.updateMany({ where: { id: { in: tlDashboards.map((u) => u.id) } }, data: { dashboard: null } });
  salesUserId = by(SALES).id; salesDashboard = by(SALES).dashboard;
  // never SALES himself (he's on TL_A's team): the test checks he doesn't see the member's deal; a fixed order, or
  // Postgres hands back whichever row it reaches first
  const memberOf = async (tl: string) => (await prisma.employee.findFirstOrThrow({ where: { teamLeaderId: by(tl).employee!.id, user: { status: "ACTIVE", email: { not: SALES } } }, orderBy: { id: "asc" }, select: { id: true } })).id;
  [memberA, memberB] = await Promise.all([memberOf(TL_A), memberOf(TL_B)]);
  const adminId = by(ADMIN).id;
  await teamData(memberA, adminId, "A");
  await teamData(memberB, adminId, "B");
  // «شغل من بره» tomorrow for team A's member, waiting for his TL (no balance needed)
  const tomorrow = cairoDay(new Date(Date.now() + 86_400_000));
  leaveId = (await prisma.leaveRequest.create({ data: { employeeId: memberA, type: "شغل من بره", fromDay: new Date(`${tomorrow}T00:00:00Z`), toDay: new Date(`${tomorrow}T00:00:00Z`), days: 1, reason: T, tlUserId: by(TL_A).id } })).id;
  mark(leaveId);
});

after(async () => {
  for (const u of tlDashboards) await prisma.user.update({ where: { id: u.id }, data: { dashboard: u.dashboard } });
  await prisma.user.update({ where: { id: salesUserId }, data: { dashboard: salesDashboard } });
  await prisma.auditLog.deleteMany({ where: { entity: "User", entityId: salesUserId, module: "access", action: "update", at: { gte: STARTED } } });
  await prisma.auditLog.deleteMany({ where: { entity: "LeaveRequest", entityId: leaveId } });
  await prisma.leaveRequest.deleteMany({ where: { id: leaveId } });
  await cleanLeaveNotices(memberA, STARTED);
  await prisma.contract.deleteMany({ where: { id: { in: contractIds } } });
  await prisma.deal.deleteMany({ where: { id: { in: dealIds } } });
  await prisma.unit.deleteMany({ where: { id: { in: unitIds } } });
  await prisma.leadVisit.deleteMany({ where: { leadId: { in: leadIds } } });
  await prisma.salesActivity.deleteMany({ where: { id: { in: farmingIds } } });
  await prisma.lead.deleteMany({ where: { id: { in: leadIds } } });
  await prisma.$disconnect();
});

const get = async <B>(path: string, cookie: string) => {
  const r = await call(path, { cookie });
  assert.equal(r.status, 200, `${path} → ${r.status} ${JSON.stringify(r.body)}`);
  return r.body as B;
};
const items = (d: TlDashboard, key: string) => d.attention.find((a) => a.key === key)?.items ?? [];

test("client 2/12 · a Team Leader opens on his own team's dashboard, with its own cards", async () => {
  assert.deepEqual(await get<DashboardLayoutView>("/dashboard/layout", tlA), { layout: "tl", landing: "/dashboard" });
  const mine = await get<MyDashLayout>("/dashboard/my-layout", tlA);
  assert.deepEqual(mine.cards.map((c) => c.id), [...TL_CARDS]);
  const d = await get<TlDashboard>("/dashboard/tl?period=month", tlA);
  // the owners' money, purchases, marketing and company totals aren't on it; the target is the quarter's only
  for (const k of ["money", "balances", "advances", "purchases", "marketing", "income"] as const) assert.equal(d[k], null, k);
  assert.equal(d.strip.company, null);
  assert.equal(d.strip.collected, null);
  assert.equal(d.targets.year, null);
  assert.ok(d.targets.quarter);
  assert.equal(d.teams.length, 1);
  assert.ok(d.teams[0]!.members.some((m) => m.employeeId === memberA));
  assert.ok(!d.teams[0]!.members.some((m) => m.employeeId === memberB), "another team's person");
  assert.ok(d.ranking.rows.every((r) => r.employeeId !== memberB));
});

test("client 2/12 · his team's numbers only: another team's lead, deal and installment never appear", async () => {
  const [a, b] = await Promise.all([get<TlDashboard>("/dashboard/tl?period=month", tlA), get<TlDashboard>("/dashboard/tl?period=month", tlB)]);
  // «التحصيل»: his team's clients only
  assert.ok(a.collections!.some((c) => c.code === `C-${T}A`));
  assert.ok(!a.collections!.some((c) => c.code === `C-${T}B`));
  assert.ok(b.collections!.some((c) => c.code === `C-${T}B`));
  assert.ok(!b.collections!.some((c) => c.code === `C-${T}A`));
  // «محتاج انتباهك»: leads 24 hours without an action, his team's
  assert.ok(items(a, "idleDay").some((x) => x.href === `/leads?open=${leadIds[0]}`));
  assert.ok(!items(a, "idleDay").some((x) => x.href === `/leads?open=${leadIds[1]}`));
  assert.ok(items(b, "idleDay").some((x) => x.href === `/leads?open=${leadIds[1]}`));
  // the Showings / Farming lists (as on Nancy's page): his people's only, a Showing opens its lead
  assert.ok(a.visits.items.some((x) => x.href === `/leads?open=${leadIds[0]}`));
  assert.ok(!a.visits.items.some((x) => x.href === `/leads?open=${leadIds[1]}`));
  assert.ok(b.visits.items.some((x) => x.href === `/leads?open=${leadIds[1]}`));
  assert.ok(!a.meetings.items.some((x) => x.href === `/leads?open=${leadIds[0]}`));
  assert.ok(a.farming.items.some((x) => x.id === farmingIds[0]) && !a.farming.items.some((x) => x.id === farmingIds[1]));
  assert.ok(!a.attention.some((x) => x.key === "budget" || x.key === "bigDeals" || x.key === "installments"));
  // the Done Deal of the month counts on his strip (at least ours); his attendance is his team only
  assert.ok(a.strip.doneDeals.now >= 1);
  assert.ok(a.inventory && a.inventory.added >= 1);
  const teamA = (await prisma.employee.findMany({ where: { OR: [{ teamLeaderId: a.teams[0]!.tlId }, { id: a.teams[0]!.tlId }] }, select: { id: true } })).map((e) => e.id);
  assert.ok(a.attendance.people.every((p) => teamA.includes(p.employeeId)));
  assert.ok(!a.attendance.people.some((p) => p.employeeId === memberB));
});

test("client 2/12 · «طلبات مستنية موافقتك»: TL A approves his member's request from the dashboard; TL B can't", async () => {
  const a = await get<TlDashboard>("/dashboard/tl", tlA);
  const row = a.approvals.find((x) => x.id === leaveId)!;
  assert.deepEqual([row.kind, row.type, row.from === row.to], ["leave", "شغل من بره", true]);
  assert.ok(!(await get<TlDashboard>("/dashboard/tl", tlB)).approvals.some((x) => x.id === leaveId));
  assert.equal((await call(`/hr/leaves/${leaveId}/approve`, { method: "POST", cookie: tlB })).status, 403);
  assert.equal((await call(`/hr/leaves/${leaveId}/approve`, { method: "POST", cookie: tlA })).status, 201);
  assert.equal((await prisma.leaveRequest.findUniqueOrThrow({ where: { id: leaveId } })).status, "APPROVED_BY_TL");
  assert.ok(!(await get<TlDashboard>("/dashboard/tl", tlA)).approvals.some((x) => x.id === leaveId));
});

test("client 2/12 · the dashboard is a choice the admin makes per person (audited); a salesperson can't", async () => {
  // by default a salesperson has his role's: the TL's page is refused
  assert.equal((await call("/dashboard/tl", { cookie: sales })).status, 403);
  assert.equal((await call(`/access/users/${salesUserId}/dashboard`, { method: "PUT", cookie: sales, body: { dashboard: "tl" } })).status, 403);
  const r = await call(`/access/users/${salesUserId}/dashboard`, { method: "PUT", cookie: admin, body: { dashboard: "tl" } });
  assert.equal(r.status, 200);
  assert.equal((r.body as { dashboard: string | null }).dashboard, "tl");
  const audit = await prisma.auditLog.findFirst({ where: { entity: "User", entityId: salesUserId, action: "update", at: { gte: STARTED } }, orderBy: { at: "desc" } });
  assert.deepEqual([audit?.before, audit?.after], [{ dashboard: salesDashboard }, { dashboard: "tl" }]);
  // given to him, he sees his own «team»: himself, never another salesperson's deal
  assert.deepEqual(await get<DashboardLayoutView>("/dashboard/layout", sales), { layout: "tl", landing: "/dashboard" });
  const d = await get<TlDashboard>("/dashboard/tl?period=month", sales);
  assert.ok(!d.collections!.some((c) => c.code === `C-${T}A` || c.code === `C-${T}B`));
  // a company page he can't see falls back to his role's; null = the default again
  assert.equal((await call(`/access/users/${salesUserId}/dashboard`, { method: "PUT", cookie: admin, body: { dashboard: "ahmed" } })).status, 200);
  assert.equal((await get<DashboardLayoutView>("/dashboard/layout", sales)).layout, "role");
  assert.equal((await call(`/access/users/${salesUserId}/dashboard`, { method: "PUT", cookie: admin, body: { dashboard: "nope" } })).status, 400);
  assert.equal((await call(`/access/users/${salesUserId}/dashboard`, { method: "PUT", cookie: admin, body: { dashboard: null } })).status, 200);
  assert.equal((await call("/dashboard/tl")).status, 401);
});
