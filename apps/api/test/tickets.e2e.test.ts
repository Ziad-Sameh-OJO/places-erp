/**
 * M-06 · tickets end-to-end: who may open / see / act (4.1), each type's route (2.2), reply → In Progress, transfer
 * keeps the history (2.3), the department closes (7.2 · 35), the SLA escalation (2.4, the worker's job) and the
 * response report (6.1). A salesperson opens; Inventory (Manar) and Marketing (Rahma) handle; Nancy gets disputes.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { ticketSlaTick } from "../../worker/src/processors/ticket-sla.ts";
import { call, session } from "./helpers.ts";

const NO_TICKETS = "mohamed.sami@places-egy.com"; // gets a per-person override «tickets: nothing» for the 403 test
let admin: string, sales: string, manar: string, rahma: string, noTickets: string, noTicketsId: string;
const tickets: string[] = [];

before(async () => {
  [admin, sales, manar, rahma] = await Promise.all(["ahmed.eslam@places-egy.com", "anasharirah@places-egy.com", "manarahmed@places-egy.com", "rahma.hassan@places-egy.com"].map((e) => session(e)));
  noTicketsId = (await prisma.user.findUniqueOrThrow({ where: { email: NO_TICKETS } })).id;
  await prisma.permissionOverride.upsert({ where: { userId_module: { userId: noTicketsId, module: "tickets" } }, create: { userId: noTicketsId, module: "tickets", actions: [] }, update: { actions: [] } });
  noTickets = await session(NO_TICKETS);
});

after(async () => {
  await prisma.permissionOverride.deleteMany({ where: { userId: noTicketsId, module: "tickets" } });
  await prisma.notification.deleteMany({ where: { OR: tickets.map((id) => ({ link: { contains: id } })) } });
  await prisma.ticket.deleteMany({ where: { id: { in: tickets } } });
  await prisma.$disconnect();
});

async function open(cookie: string, body: Record<string, unknown>) {
  const r = await call("/tickets", { method: "POST", cookie, body: { priority: "normal", ...body } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  tickets.push(r.body.id);
  return r.body as { id: string; code: string };
}

test("without «tickets» permission: 403 everywhere; the response report needs «reports: view»", async () => {
  assert.equal((await call("/tickets", { cookie: noTickets })).status, 403);
  assert.equal((await call("/tickets", { method: "POST", cookie: noTickets, body: { type: "request", department: "HR", title: "ممنوع" } })).status, 403);
  assert.equal((await call("/tickets/report", { cookie: sales })).status, 403);
  // 11.20 (9 Nov): «reports» is the heads' and whoever they list — the Inventory Manager isn't any more
  assert.equal((await call("/tickets/report", { cookie: manar })).status, 403);
  assert.equal((await call("/tickets/report", { cookie: admin })).status, 200);
});

test("each type goes to its own department (M-06 2.2); a plain request goes where it was sent, from «أقسام التذاكر»", async () => {
  const dept = async (id: string) => (await prisma.ticket.findUniqueOrThrow({ where: { id } })).department;
  assert.equal(await dept((await open(sales, { type: "hr_letter", department: "Inventory", title: "E2E HR Letter للسفارة" })).id), "HR");
  assert.equal(await dept((await open(sales, { type: "dispute", title: "E2E نزاع على عميل" })).id), "الإدارة");
  // the List request is opened from the leads page, so it carries its units (2.32 · list-requests.e2e)
  assert.equal((await call("/tickets", { method: "POST", cookie: sales, body: { type: "list", title: "E2E List وحدات التجمع" } })).status, 400);
  assert.equal(await dept((await open(sales, { type: "purchase", title: "E2E صيانة تكييف" })).id), "Accounts");
  const noDept = await call("/tickets", { method: "POST", cookie: sales, body: { type: "request", title: "E2E من غير قسم" } });
  assert.equal(noDept.status, 400);
  assert.match(JSON.stringify(noDept.body), /اختار القسم/);
  assert.equal((await call("/tickets", { method: "POST", cookie: sales, body: { type: "request", department: "المريخ", title: "E2E قسم مش موجود" } })).status, 400);
  assert.equal((await call("/tickets", { method: "POST", cookie: sales, body: { type: "excuse", title: "E2E" } })).status, 400);
});

test("the flow: open → the department answers (In Progress) → transferred, history kept → resolved → the department closes", async () => {
  const t = await open(sales, { type: "request", department: "Inventory", priority: "high", title: "E2E بيانات وحدة 304" });
  assert.match(t.code, /^TK-\d+$/);
  const audit = (action: string) => prisma.auditLog.count({ where: { entity: "Ticket", entityId: t.id, action } });
  assert.equal(await audit("create"), 1);
  // Inventory sees it and was told; Marketing doesn't see another department's ticket
  assert.ok((await call("/tickets?view=assigned&pageSize=100", { cookie: manar })).body.items.some((x: { id: string }) => x.id === t.id));
  assert.equal((await call(`/tickets/${t.id}`, { cookie: rahma })).status, 404);
  assert.ok(await prisma.notification.count({ where: { link: { contains: t.id }, userId: (await prisma.user.findUniqueOrThrow({ where: { email: "manarahmed@places-egy.com" } })).id } }));
  // the one who opened it writes, the status stays; only the department moves it
  assert.equal((await call(`/tickets/${t.id}/replies`, { method: "POST", cookie: sales, body: { text: "محتاجها النهارده" } })).body.status, "Open");
  assert.equal((await call(`/tickets/${t.id}/replies`, { method: "POST", cookie: sales, body: { text: "x", status: "Resolved" } })).status, 403);
  const replied = await call(`/tickets/${t.id}/replies`, { method: "POST", cookie: manar, body: { text: "بنجهزها" } });
  assert.equal(replied.status, 200, JSON.stringify(replied.body));
  assert.equal(replied.body.status, "In Progress");
  assert.ok(replied.body.firstReplyAt);
  // wrong department → transfer: still open, history kept, now Marketing's
  assert.equal((await call(`/tickets/${t.id}/transfer`, { method: "POST", cookie: sales, body: { department: "Marketing" } })).status, 403);
  assert.equal((await call(`/tickets/${t.id}/transfer`, { method: "POST", cookie: manar, body: { department: "Marketing" } })).status, 200);
  assert.equal((await call(`/tickets/${t.id}`, { cookie: manar })).status, 404);
  const moved = (await call(`/tickets/${t.id}`, { cookie: rahma })).body;
  assert.equal(moved.department, "Marketing");
  assert.equal(moved.status, "In Progress");
  assert.deepEqual(moved.events.map((e: { kind: string }) => e.kind), ["open", "reply", "reply", "status", "transfer"]);
  // close only after Resolved, and only by the department
  assert.equal((await call(`/tickets/${t.id}/close`, { method: "POST", cookie: rahma })).status, 400);
  assert.equal((await call(`/tickets/${t.id}/replies`, { method: "POST", cookie: rahma, body: { text: "اتبعتت", status: "Resolved" } })).body.status, "Resolved");
  // client 17/12: settled → off «طلباتي» and the «مفتوحة» list; a Resolved ticket still takes a chat and goes back a stage
  const has = async (view: string, cookie: string) => (await call(`/tickets?view=${view}&pageSize=100`, { cookie })).body.items.some((x: { id: string }) => x.id === t.id);
  assert.equal(await has("mine", sales), false);
  assert.equal(await has("open", admin), false);
  assert.equal((await call(`/tickets/${t.id}/replies`, { method: "POST", cookie: sales, body: { text: "لسه موصلتش" } })).body.status, "Resolved");
  assert.equal((await call(`/tickets/${t.id}/reopen`, { method: "POST", cookie: sales })).status, 403);
  const back = (await call(`/tickets/${t.id}/reopen`, { method: "POST", cookie: rahma })).body;
  assert.equal(back.status, "In Progress");
  assert.equal(await has("mine", sales), true);
  assert.equal(await has("open", admin), true);
  assert.ok((await audit("reopen")) >= 1);
  assert.equal((await call(`/tickets/${t.id}/replies`, { method: "POST", cookie: rahma, body: { text: "اتبعتت فعلاً", status: "Resolved" } })).body.status, "Resolved");
  assert.equal((await call(`/tickets/${t.id}/close`, { method: "POST", cookie: sales })).status, 403);
  const closed = await call(`/tickets/${t.id}/close`, { method: "POST", cookie: rahma });
  assert.equal(closed.body.status, "Closed");
  assert.equal((await call(`/tickets/${t.id}/replies`, { method: "POST", cookie: rahma, body: { text: "تاني" } })).status, 400);
  for (const a of ["reply", "transfer", "close"]) assert.ok((await audit(a)) >= 1, a);
  // the requester still sees it under «اتقفلت»; the admin sees everything
  assert.ok((await call("/tickets?view=closed&pageSize=100", { cookie: sales })).body.items.some((x: { id: string }) => x.id === t.id));
  assert.equal((await call(`/tickets/${t.id}`, { cookie: admin })).status, 200);
});

test("SLA (M-06 2.4 · 7.1): no reply in 24 working hours → escalated to Inventory's manager once; a dispute past 48h → Nancy", async () => {
  const req = await open(sales, { type: "request", department: "Inventory", title: "E2E محدش رد" });
  const dispute = await open(sales, { type: "dispute", title: "E2E نزاع اتأخر" });
  const fresh = await open(sales, { type: "request", department: "Inventory", title: "E2E لسه جديدة" });
  const now = new Date();
  await prisma.ticket.update({ where: { id: req.id }, data: { createdAt: new Date(now.getTime() - 10 * 86_400_000) } }); // 10 days: > 24 working hours whatever the day
  await prisma.ticket.update({ where: { id: dispute.id }, data: { createdAt: new Date(now.getTime() - 49 * 3_600_000) } });
  assert.ok((await call("/tickets?view=late&pageSize=100", { cookie: manar })).body.items.some((x: { id: string }) => x.id === req.id));

  await ticketSlaTick(now);
  const [r, d, f] = await Promise.all([req, dispute, fresh].map((x) => prisma.ticket.findUniqueOrThrow({ where: { id: x.id }, include: { events: true } })));
  assert.ok(r!.escalatedAt && d!.escalatedAt);
  assert.equal(f!.escalatedAt, null);
  assert.ok(r!.events.some((e) => e.kind === "escalate" && e.byUserId === null));
  const told = async (id: string, email: string) =>
    prisma.notification.count({ where: { link: { contains: id }, important: true, userId: (await prisma.user.findUniqueOrThrow({ where: { email } })).id } });
  assert.equal(await told(req.id, "manarahmed@places-egy.com"), 1); // Inventory's Department Head
  assert.equal(await told(req.id, "marwamostafa@places-egy.com"), 0); // staff only got the new-ticket notice, not the escalation
  assert.equal(await told(dispute.id, "nancy.eslam@places-egy.com"), 1);
  assert.equal(await prisma.auditLog.count({ where: { entityId: req.id, action: "escalate" } }), 1);

  await ticketSlaTick(now); // idempotent: the worker may run twice
  assert.equal(await told(req.id, "manarahmed@places-egy.com"), 1);
  assert.equal(await prisma.ticketEvent.count({ where: { ticketId: req.id, kind: "escalate" } }), 1);
});

test("client 29/11: a late ticket moved to another department starts its SLA over there, and is escalated there on its own", async () => {
  const t = await open(sales, { type: "request", department: "Inventory", title: "E2E اتحوّلت متأخرة" });
  await prisma.ticket.update({ where: { id: t.id }, data: { createdAt: new Date(Date.now() - 10 * 86_400_000) } });
  await ticketSlaTick(new Date());
  const escalations = () => prisma.ticketEvent.count({ where: { ticketId: t.id, kind: "escalate" } });
  assert.equal(await escalations(), 1);
  assert.equal((await call(`/tickets/${t.id}/replies`, { method: "POST", cookie: manar, body: { text: "مش عندنا" } })).status, 200);
  const firstReplyAt = (await prisma.ticket.findUniqueOrThrow({ where: { id: t.id } })).firstReplyAt;

  const movedAt = Date.now();
  assert.equal((await call(`/tickets/${t.id}/transfer`, { method: "POST", cookie: manar, body: { department: "Marketing" } })).status, 200);
  const fresh = (await call(`/tickets/${t.id}`, { cookie: rahma })).body;
  assert.equal(fresh.late, false); // a fresh clock at Marketing
  assert.ok(Date.parse(fresh.slaStartAt) >= movedAt - 1000, fresh.slaStartAt);
  assert.ok(!(await call("/tickets?view=late&pageSize=100", { cookie: rahma })).body.items.some((x: { id: string }) => x.id === t.id));
  await ticketSlaTick(new Date());
  assert.equal(await escalations(), 1); // not escalated again before Marketing's own SLA passes

  // Marketing's 24 working hours pass with no reply from Marketing (Inventory's reply doesn't count) → late, escalated again
  await prisma.ticket.update({ where: { id: t.id }, data: { slaStartAt: new Date(Date.now() - 10 * 86_400_000) } });
  assert.equal((await call(`/tickets/${t.id}`, { cookie: rahma })).body.late, true);
  await ticketSlaTick(new Date());
  assert.equal(await escalations(), 2);
  // Marketing answers: no longer late; the response report keeps the ticket's original first reply
  const answered = (await call(`/tickets/${t.id}/replies`, { method: "POST", cookie: rahma, body: { text: "بنشوفها" } })).body;
  assert.equal(answered.late, false);
  assert.equal(answered.firstReplyAt, firstReplyAt!.toISOString());
});

test("15 Nov: a ticket to a person in another department — they see it, reply and transfer it to a person; others don't see it", async () => {
  const user = (email: string) => prisma.user.findUniqueOrThrow({ where: { email }, select: { id: true, employee: { select: { name: true } } } });
  const [marwa, sara, abdo] = await Promise.all(["marwamostafa@places-egy.com", "sara.abdelhalim@places.com", "abdelrahman.bayomy@places-egy.com"].map(user));
  const [marwaS, saraS, abdoS] = await Promise.all(["marwamostafa@places-egy.com", "sara.abdelhalim@places.com", "abdelrahman.bayomy@places-egy.com"].map((e) => session(e)));
  const has = (body: { items: { id: string }[] }, id: string) => body.items.some((x) => x.id === id);

  assert.equal((await call("/tickets", { method: "POST", cookie: sales, body: { type: "request", assigneeIds: ["no-such-user"], title: "E2E لحد مش موجود" } })).status, 400);
  const t = await open(sales, { type: "request", assigneeIds: [marwa!.id], title: "E2E لمروة بالاسم" });
  const row = await prisma.ticket.findUniqueOrThrow({ where: { id: t.id }, include: { assignees: true } });
  assert.equal(row.department, "Inventory"); // the person's department: the report and the escalation follow it
  assert.equal(row.forDepartment, false);
  assert.deepEqual(row.assignees.map((a) => a.userId), [marwa!.id]);
  // told: the person, not the rest of the department
  assert.equal(await prisma.notification.count({ where: { link: { contains: t.id }, userId: marwa!.id } }), 1);
  assert.equal(await prisma.notification.count({ where: { link: { contains: t.id }, userId: sara!.id } }), 0);

  // the assignee sees it («تيكتات ليا», «مهامي النهارده», by assignee) and replies as the handler
  const d = (await call(`/tickets/${t.id}`, { cookie: marwaS })).body;
  assert.deepEqual(d.assignees.map((a: { id: string }) => a.id), [marwa!.id]);
  assert.equal(d.can.assign, true);
  assert.ok(has((await call("/tickets?view=forMe&pageSize=100", { cookie: marwaS })).body, t.id));
  assert.ok(has((await call(`/tickets?assignee=${marwa!.id}&department=Inventory&pageSize=100`, { cookie: admin })).body, t.id));
  assert.ok((await call("/home/tickets", { cookie: marwaS })).body.some((x: { id: string }) => x.id === t.id));
  const replied = await call(`/tickets/${t.id}/replies`, { method: "POST", cookie: marwaS, body: { text: "حاضر" } });
  assert.equal(replied.status, 200, JSON.stringify(replied.body));
  assert.equal(replied.body.status, "In Progress");
  assert.ok(replied.body.firstReplyAt);
  // same department but not named: no; another department: no; the department's head: yes
  assert.equal((await call(`/tickets/${t.id}`, { cookie: saraS })).status, 404);
  assert.equal((await call(`/tickets/${t.id}/replies`, { method: "POST", cookie: saraS, body: { text: "x" } })).status, 404);
  assert.equal((await call(`/tickets/${t.id}`, { cookie: rahma })).status, 404);
  assert.equal((await call(`/tickets/${t.id}`, { cookie: manar })).status, 200);
  assert.equal((await call(`/tickets/${t.id}/take`, { method: "POST", cookie: saraS })).status, 404);

  // the opener may not reassign; the assignee transfers it to a person in Marketing — audited, the history line kept
  assert.equal((await call(`/tickets/${t.id}/assign`, { method: "POST", cookie: sales, body: { userIds: [abdo!.id] } })).status, 403);
  const moved = await call(`/tickets/${t.id}/assign`, { method: "POST", cookie: marwaS, body: { userIds: [abdo!.id] } });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.equal((await call(`/tickets/${t.id}`, { cookie: marwaS })).status, 404);
  const now = (await call(`/tickets/${t.id}`, { cookie: abdoS })).body;
  assert.equal(now.department, "Marketing");
  assert.equal(now.events.at(-1).text, `اتحوّلت من ${marwa!.employee!.name} لـ ${abdo!.employee!.name}`);
  assert.equal(await prisma.auditLog.count({ where: { entity: "Ticket", entityId: t.id, action: "assign" } }), 1);
  assert.equal(await prisma.notification.count({ where: { link: { contains: t.id }, userId: abdo!.id } }), 1);
  // add a person: both have it
  assert.equal((await call(`/tickets/${t.id}/assign`, { method: "POST", cookie: abdoS, body: { userIds: [marwa!.id], add: true } })).status, 200);
  assert.equal((await call(`/tickets/${t.id}`, { cookie: marwaS })).body.assignees.length, 2);
  assert.equal((await call(`/tickets/${t.id}/assign`, { method: "POST", cookie: abdoS, body: { userIds: [marwa!.id], add: true } })).status, 400);
});

test("15 Nov: a department's ticket works as before; «خدها» assigns it to whoever took it", async () => {
  const sara = await prisma.user.findUniqueOrThrow({ where: { email: "sara.abdelhalim@places.com" }, select: { id: true, employee: { select: { name: true } } } });
  const [saraS, marwaS] = await Promise.all(["sara.abdelhalim@places.com", "marwamostafa@places-egy.com"].map((e) => session(e)));
  const t = await open(sales, { type: "request", department: "Inventory", title: "E2E لقسم الانفنتوري" });
  assert.ok((await call("/home/tickets", { cookie: marwaS })).body.some((x: { id: string }) => x.id === t.id));
  assert.equal((await call(`/tickets/${t.id}/take`, { method: "POST", cookie: rahma })).status, 404);
  const took = await call(`/tickets/${t.id}/take`, { method: "POST", cookie: saraS });
  assert.equal(took.status, 200, JSON.stringify(took.body));
  assert.deepEqual(took.body.assignees.map((a: { id: string }) => a.id), [sara.id]);
  assert.equal(took.body.events.at(-1).text, `اتحوّلت من Inventory لـ ${sara.employee!.name}`);
  assert.equal(took.body.can.take, false);
  // still the department's: the others see it and may answer, but it left their «مهامي النهارده»
  assert.equal((await call(`/tickets/${t.id}`, { cookie: marwaS })).status, 200);
  assert.ok(!(await call("/home/tickets", { cookie: marwaS })).body.some((x: { id: string }) => x.id === t.id));
  assert.equal(await prisma.auditLog.count({ where: { entity: "Ticket", entityId: t.id, action: "take" } }), 1);
  // a transfer to another department lets the person go
  assert.equal((await call(`/tickets/${t.id}/transfer`, { method: "POST", cookie: saraS, body: { department: "Marketing" } })).status, 200);
  const after = (await call(`/tickets/${t.id}`, { cookie: rahma })).body;
  assert.deepEqual(after.assignees, []);
  assert.equal(after.events.at(-1).text, `اتحوّلت من ${sara.employee!.name} لـ Marketing`);
});

test("response report (M-06 6.1): per department, closed in the SLA ÷ all tickets; a bad month is refused", async () => {
  const r = await call("/tickets/report", { cookie: admin });
  assert.equal(r.status, 200);
  assert.match(r.body.month, /^\d{4}-\d{2}$/);
  const inv = r.body.rows.find((x: { department: string }) => x.department === "Inventory");
  assert.ok(inv.total >= 1);
  assert.ok(inv.percent === null || (inv.percent >= 0 && inv.percent <= 100));
  assert.ok(r.body.rows.some((x: { department: string }) => x.department === "HR"));
  assert.equal((await call("/tickets/report?month=2026-13", { cookie: admin })).status, 400);
  const s = await call("/tickets/summary", { cookie: manar });
  assert.equal(s.status, 200);
  assert.equal(s.body.department, "Inventory");
});
