/**
 * client 2/12 «Nancy Dashboard» end-to-end: the Office Manager opens on her own dashboard (Ahmed's cards without
 * Marketing, with today's attendance first and her team's tasks second); each back-office person's box has today's tasks,
 * tickets and actions; her people filter is remembered; the period's Showings come as a list; the late tasks and tickets
 * are in «محتاج انتباهك»; a salesperson is refused; Ahmed's dashboard is unchanged.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import type { AhmedDashboard, DashboardLayoutView, MyDashLayout, OfficeDashboard, TodayLine } from "@places/contracts";
import { DASH_CARDS, NANCY_CARDS } from "@places/domain";
import { call, mark, session } from "./helpers.ts";

const T = `NCY${Date.now().toString(36)}`;
const NANCY = "nancy.eslam@places-egy.com", MANAR = "manarahmed@places-egy.com", SALES = "anasharirah@places-egy.com";
let nancy: string, ahmed: string, sales: string, manarId: string, nancyId: string, savedPeople: string[] = [];
let leadId: string, ticketId: string, sentTicketId: string, attendanceId: string | null = null;
const taskIds: string[] = [];
const cairoDay = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(d);

before(async () => {
  mark(T);
  [nancy, ahmed, sales] = await Promise.all([NANCY, "ahmed.eslam@places-egy.com", SALES].map((e) => session(e)));
  const [manar, n, s] = await Promise.all([MANAR, NANCY, SALES].map((email) => prisma.user.findUniqueOrThrow({ where: { email }, select: { id: true, dashboardPeople: true, employee: { select: { id: true } } } })));
  manarId = manar!.id; nancyId = n!.id; savedPeople = n!.dashboardPeople;
  const today = cairoDay();
  // a task of hers today, one left from 2020 (late: «محتاج انتباهك»), a ticket assigned to her opened in 2020 (past its SLA)
  for (const [title, dueOn] of [[`${T} today`, today], [`${T} old`, "2020-01-05"]] as const)
    taskIds.push((await prisma.task.create({ data: { kind: "team", title, toUserId: manarId, dueOn: new Date(`${dueOn}T00:00:00Z`) } })).id);
  ticketId = (await prisma.ticket.create({ data: { type: "request", department: "Inventory", title: `${T} تذكرة`, fromUserId: s!.id, createdAt: new Date("2020-01-05T10:00:00Z"), assignees: { create: { userId: manarId } } } })).id;
  // client 10/12: a ticket Manar sent herself, still open (her «تذاكر وطلبات» line)
  sentTicketId = (await prisma.ticket.create({ data: { type: "request", department: "HR", title: `${T} طلبها`, fromUserId: manarId } })).id;
  // something she did in the system today
  await prisma.auditLog.create({ data: { userId: manarId, module: "inventory", entity: "Unit", entityId: T, action: "create", after: { code: `U-${T}` } } });
  // a Showing now on a lead of the salesperson's
  leadId = (await prisma.lead.create({ data: { code: `L-${T}`, name: `${T} عميل`, phones: [], area: "التجمع", type: "Rent", channel: "Facebook", stage: "VISIT", assignedToId: s!.employee!.id, createdById: s!.id } })).id;
  await prisma.leadVisit.create({ data: { leadId, kind: "visit", at: new Date(), byUserId: s!.id } });
  // Manar late today, only if the real day has no row yet (the DB is shared: a real row is never touched)
  const day = new Date(`${today}T00:00:00Z`);
  if (!(await prisma.attendanceDay.findUnique({ where: { employeeId_day: { employeeId: manar!.employee!.id, day } } })))
    attendanceId = (await prisma.attendanceDay.create({ data: { employeeId: manar!.employee!.id, day, checkInAt: new Date(), lateMinutes: 20, source: "system" } })).id;
});

after(async () => {
  await prisma.user.update({ where: { id: nancyId }, data: { dashboardPeople: savedPeople } });
  if (attendanceId) await prisma.attendanceDay.deleteMany({ where: { id: attendanceId } });
  await prisma.leadVisit.deleteMany({ where: { leadId } });
  await prisma.lead.deleteMany({ where: { id: leadId } });
  await prisma.auditLog.deleteMany({ where: { entityId: T } });
  await prisma.ticket.deleteMany({ where: { id: { in: [ticketId, sentTicketId] } } });
  await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
  await prisma.$disconnect();
});

const get = async <B>(path: string, cookie: string) => {
  const r = await call(path, { cookie });
  assert.equal(r.status, 200, `${path} → ${r.status}`);
  return r.body as B;
};

test("client 2/12 · Nancy opens on her own dashboard: attendance first, team tasks second, no Marketing; Ahmed's is unchanged", async () => {
  assert.deepEqual(await get<DashboardLayoutView>("/dashboard/layout", nancy), { layout: "nancy", landing: "/dashboard" });
  assert.deepEqual(await get<DashboardLayoutView>("/dashboard/layout", ahmed), { layout: "ahmed", landing: "/dashboard" });
  const [mine, his] = await Promise.all([get<MyDashLayout>("/dashboard/my-layout", nancy), get<MyDashLayout>("/dashboard/my-layout", ahmed)]);
  assert.deepEqual(mine.cards.map((c) => c.id).sort(), [...NANCY_CARDS].sort());
  assert.ok(!mine.cards.some((c) => c.id === "marketing"));
  assert.deepEqual(his.cards.map((c) => c.id).sort(), [...DASH_CARDS].sort());
  // her page is the owners' one: the money and the advances come too (read only)
  const d = await get<AhmedDashboard>("/dashboard/ahmed", nancy);
  assert.ok(d.advances, "«السلف» on her page");
  assert.ok(d.money || d.balances, "«الفلوس» on her page");
  // Ahmed's «محتاج انتباهك» doesn't get her lines
  const a = await get<AhmedDashboard>("/dashboard/ahmed", ahmed);
  assert.ok(!a.attention.some((x) => x.key === "tasks" || x.key === "tickets"));
});

test("client 2/12 · «حضور النهارده» and «Team tasks»: Manar's mark, tasks, ticket and today's actions", async () => {
  const o = await get<OfficeDashboard>("/dashboard/office", nancy);
  assert.equal(o.attendance.day, cairoDay());
  assert.ok(!o.attendance.people.some((p) => p.name === "Ahmed Islam"), "the owners aren't on the attendance");
  const att = o.attendance.people.find((p) => p.name === "Manar Ahmed")!;
  assert.ok(att);
  if (attendanceId) { assert.equal(att.mark, "late"); assert.equal(att.lateMinutes, 20); assert.ok(att.checkIn); }
  // the back office by role: Manar in, a salesperson and Nancy herself out
  const names = o.team.map((p) => p.name);
  assert.ok(names.includes("Manar Ahmed") && names.includes("Hadeer Tarek"));
  assert.ok(!names.includes("Anas") && !names.includes("Nancy Islam") && !names.includes("Ahmed Islam"));
  const box = o.team.find((p) => p.userId === manarId)!;
  const task = box.tasks.find((x) => x.text === `${T} today`)!;
  assert.deepEqual([task.done, task.late, task.href], [false, false, `/tasks?id=${taskIds[0]}`]);
  assert.equal(box.tasks.find((x) => x.text === `${T} old`)?.late, true);
  const ticket = box.tasks.find((x) => x.id === ticketId)!;
  assert.equal(ticket.late, true);
  assert.match(ticket.text, /^TK-\d+ · /);
  assert.deepEqual(box.logs.find((l) => l.ref === `U-${T}`), { at: box.logs.find((l) => l.ref === `U-${T}`)!.at, verb: "إضافة", noun: "وحدة", ref: `U-${T}` });
});

test("client 10/12 · «Team tasks»: the tickets and requests a person sent and still open, with the page that opens them", async () => {
  const o = await get<OfficeDashboard>("/dashboard/office", nancy);
  const box = o.team.find((p) => p.userId === manarId)!;
  const sent = box.requests.find((x) => x.id === sentTicketId)!;
  assert.deepEqual([sent.kind, sent.on, sent.href], ["ticket", false, `/tickets?id=${sentTicketId}`]);
  assert.match(sent.ref, new RegExp(`^TK-\\d+ · ${T} طلبها$`));
  // the ticket assigned to her stays with her tasks, it isn't one she sent
  assert.ok(!box.requests.some((x) => x.id === ticketId));
});

test("client 14/12 · «Team tasks»: what waits on a person is what their own «مهامي النهارده» lists (approvals by role too)", async () => {
  const [o, manar] = await Promise.all([get<OfficeDashboard>("/dashboard/office", nancy), session(MANAR)]);
  const box = o.team.find((p) => p.userId === manarId)!;
  const [tasks, tickets] = await Promise.all([get<TodayLine[]>("/home/tasks", manar), get<TodayLine[]>("/home/tickets", manar)]);
  const ids = (xs: TodayLine[]) => xs.map((x) => `${x.kind}:${x.id}`).sort();
  assert.deepEqual(ids(box.waiting.today.filter((x) => x.kind === "task" || x.kind === "retouch")), ids(tasks));
  assert.deepEqual(ids(box.waiting.today.filter((x) => x.kind === "ticket")), ids(tickets));
  // a salesperson's box isn't there at all; every box carries the three parts
  for (const p of o.team) assert.ok(Array.isArray(p.waiting.today) && Array.isArray(p.waiting.leads) && typeof p.waiting.duplicates === "number");
});

test("client 2/12 · the Showings as a list (time · salesperson · company), a line opens its lead; the late tasks and tickets need attention", async () => {
  const o = await get<OfficeDashboard>("/dashboard/office?period=today", nancy);
  const v = o.visits.items.find((x) => x.href === `/leads?open=${leadId}`)!;
  assert.ok(v);
  assert.equal(v.who, "Anas");
  assert.equal(v.what, `${T} عميل`); // no company: the lead's name
  assert.ok(o.visits.count >= 1);
  assert.ok(!o.meetings.items.some((x) => x.href === `/leads?open=${leadId}`));
  assert.deepEqual(o.attention.map((a) => a.key), ["tasks", "tickets"]);
  assert.ok(o.attention[0]!.items!.some((x) => x.href === `/tasks?id=${taskIds[1]}`));
  assert.ok(o.attention[1]!.items!.some((x) => x.href === `/tickets?id=${ticketId}`));
  // a period from long ago: no Showing of today
  const old = await get<OfficeDashboard>("/dashboard/office?period=range&from=2021-01-01&to=2021-01-02", nancy);
  assert.ok(!old.visits.items.some((x) => x.href === `/leads?open=${leadId}`));
});

test("client 2/12 · «Team tasks»' people filter is remembered with her layout; the cards stay", async () => {
  const before = await get<MyDashLayout>("/dashboard/my-layout", nancy);
  const r = await call("/dashboard/my-layout", { method: "PUT", cookie: nancy, body: { cards: before.cards, people: [manarId] } });
  assert.equal(r.status, 200);
  assert.deepEqual((await get<MyDashLayout>("/dashboard/my-layout", nancy)).people, [manarId]);
  assert.deepEqual((await get<OfficeDashboard>("/dashboard/office", nancy)).people, [manarId]);
  // arranging the cards (no `people` sent) keeps the filter
  await call("/dashboard/my-layout", { method: "PUT", cookie: nancy, body: { cards: before.cards } });
  assert.deepEqual((await get<MyDashLayout>("/dashboard/my-layout", nancy)).people, [manarId]);
  assert.equal((await call("/dashboard/my-layout", { method: "PUT", cookie: nancy, body: { cards: before.cards, people: "x" } })).status, 400);
});

test("client 2/12 · a salesperson is refused Nancy's cards; not signed in 401", async () => {
  assert.equal((await call("/dashboard/office", { cookie: sales })).status, 403);
  assert.equal((await call("/dashboard/office")).status, 401);
  assert.equal((await call("/dashboard/office?period=nope", { cookie: nancy })).status, 400);
});
