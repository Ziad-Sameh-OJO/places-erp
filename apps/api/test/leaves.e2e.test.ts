/**
 * 7.5 · 7.6 · leaves (M-05): Mohamed Mohsen asks → his Team Leader (Abdallah Sleem) approves → HR (Basant) records;
 * nobody else decides in his place; the TL's rejection is final with its reason; balances (annual from the file);
 * annual before the leave, sick after return with a document; no two requests on the same days; the calendar and the
 * monthly balances report (with export). Sales get 403 on HR's list. Client 29/11: Fridays and Saturdays inside a leave
 * don't count; HR's own request goes to the Office Manager (Nancy), and nobody decides their own.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { API, call, cleanLeaveNotices, session } from "./helpers.ts";

const START = new Date();
let mohsen: string, tlA: string, tlB: string, basant: string, nancy: string;
let employeeId: string;
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
const plus = (n: number) => { const d = new Date(`${today()}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** n days after the first Sunday a week from now: Sun = at(0) … Thu = at(4), so counted days are predictable (Fri/Sat off). */
const SUNDAY = (() => { let n = 7; while (new Date(`${plus(n)}T12:00:00Z`).getUTCDay() !== 0) n++; return n; })();
const at = (n: number) => plus(SUNDAY + n);

before(async () => {
  [mohsen, tlA, tlB, basant, nancy] = await Promise.all(["mohamed.mohsen@places-egy.com", "abdallah.sleem@places-egy.com", "mahmoud.ali@places-egy.com", "hr.manager@places-egy.com", "nancy.eslam@places-egy.com"].map((e) => session(e)));
  employeeId = (await prisma.employee.findFirstOrThrow({ where: { user: { email: "mohamed.mohsen@places-egy.com" } } })).id;
  await prisma.leaveRequest.deleteMany({ where: { employeeId, createdAt: { gte: new Date(Date.now() - 86_400_000) } } });
});
after(async () => {
  const ids = (await prisma.leaveRequest.findMany({ where: { employeeId, createdAt: { gte: START } }, select: { id: true } })).map((r) => r.id);
  await prisma.auditLog.deleteMany({ where: { entityId: { in: ids } } });
  await prisma.leaveRequest.deleteMany({ where: { id: { in: ids } } });
  await cleanLeaveNotices(employeeId, START);
  await prisma.$disconnect();
});

test("ask → the TL approves (nobody else can) → HR records; the balance goes down (7.5)", async () => {
  const before = (await call("/hr/leaves/mine", { cookie: mohsen })).body.balances.find((b: { type: string }) => b.type === "سنوية");
  const r = await call("/hr/leaves", { method: "POST", cookie: mohsen, body: { type: "سنوية", from: at(0), to: at(2), reason: "سفر" } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.days, 3);
  assert.equal(r.body.status, "PENDING_TL");
  assert.equal((await call(`/hr/leaves/${r.body.id}/approve`, { method: "POST", cookie: basant })).status, 403); // HR waits for the TL
  assert.equal((await call(`/hr/leaves/${r.body.id}/approve`, { method: "POST", cookie: tlB })).status, 403); // another team's TL
  const a = await call(`/hr/leaves/${r.body.id}/approve`, { method: "POST", cookie: tlA });
  assert.equal(a.status, 201, JSON.stringify(a.body));
  assert.equal(a.body.status, "APPROVED_BY_TL");
  assert.equal((await call(`/hr/leaves/${r.body.id}/approve`, { method: "POST", cookie: tlA })).status, 403); // HR's turn now
  const c = await call(`/hr/leaves/${r.body.id}/approve`, { method: "POST", cookie: basant });
  assert.equal(c.body.status, "CLOSED_BY_HR");
  const after = (await call("/hr/leaves/mine", { cookie: mohsen })).body.balances.find((b: { type: string }) => b.type === "سنوية");
  // «mine» is this year's balance: from Dec 20 or so the leave falls in January, out of the next year's
  assert.equal(after.left, before.left - (at(0).slice(0, 4) === today().slice(0, 4) ? 3 : 0));
  assert.ok(await prisma.notification.findFirst({ where: { userId: (await prisma.user.findUniqueOrThrow({ where: { email: "mohamed.mohsen@places-egy.com" } })).id, text: { contains: "اتسجّلت" }, createdAt: { gte: START } } }));
  assert.ok(await prisma.auditLog.findFirst({ where: { entity: "LeaveRequest", entityId: r.body.id, action: "close" } }));
});

test("refusals: the same days twice, annual in the past, above the balance, sick without a document; the TL's rejection is final", async () => {
  assert.equal((await call("/hr/leaves", { method: "POST", cookie: mohsen, body: { type: "سنوية", from: at(1), to: at(1) } })).body.error, "فيه طلب إجازة تاني في نفس الأيام");
  assert.equal((await call("/hr/leaves", { method: "POST", cookie: mohsen, body: { type: "سنوية", from: plus(-3), to: plus(-2) } })).body.error, "الطلب بيتعمل قبل الإجازة");
  assert.match((await call("/hr/leaves", { method: "POST", cookie: mohsen, body: { type: "سنوية", from: plus(20), to: plus(60) } })).body.error, /الرصيد/);
  assert.equal((await call("/hr/leaves", { method: "POST", cookie: mohsen, body: { type: "مرضية", from: plus(-2), to: plus(-1) } })).body.error, "الإجازة مرضية بتتسجّل بمستند");
  const r = await call("/hr/leaves", { method: "POST", cookie: mohsen, body: { type: "سنوية", from: at(30), to: at(30) } }); // a Tuesday clear of the other requests (plus(14) hit at(1) on Mondays)
  assert.equal((await call(`/hr/leaves/${r.body.id}/reject`, { method: "POST", cookie: tlA, body: { reason: "ضغط شغل" } })).body.status, "REJECTED");
  assert.equal((await call(`/hr/leaves/${r.body.id}/approve`, { method: "POST", cookie: basant })).status, 403); // final
});

test("review L1: a waiting request holds its days, and each approval checks the balance again", async () => {
  const e = await prisma.employee.findUniqueOrThrow({ where: { id: employeeId }, select: { leaveBalance: true } });
  const year = at(14).slice(0, 4);
  const used = (await prisma.leaveRequest.aggregate({ where: { employeeId, type: "سنوية", status: { in: ["APPROVED_BY_TL", "CLOSED_BY_HR"] }, fromDay: { gte: new Date(`${year}-01-01`), lte: new Date(`${year}-12-31`) } }, _sum: { days: true } }))._sum.days ?? 0;
  await prisma.employee.update({ where: { id: employeeId }, data: { leaveBalance: used + 2 } }); // 2 days left
  try {
    const a = await call("/hr/leaves", { method: "POST", cookie: mohsen, body: { type: "سنوية", from: at(14), to: at(15) } });
    assert.equal(a.status, 201, JSON.stringify(a.body));
    // the 2 days are held by the waiting request: a third day is refused at asking
    assert.match((await call("/hr/leaves", { method: "POST", cookie: mohsen, body: { type: "سنوية", from: at(17), to: at(17) } })).body.error, /الرصيد/);
    // HR lowered the balance meanwhile: the TL's approval is refused, nothing changes
    await prisma.employee.update({ where: { id: employeeId }, data: { leaveBalance: used + 1 } });
    const no = await call(`/hr/leaves/${a.body.id}/approve`, { method: "POST", cookie: tlA });
    assert.equal(no.status, 400);
    assert.equal(no.body.error, "رصيد سنوية فاضل فيه 1 يوم بس والطلب 2 يوم");
    assert.equal((await prisma.leaveRequest.findUniqueOrThrow({ where: { id: a.body.id } })).status, "PENDING_TL");
    await prisma.employee.update({ where: { id: employeeId }, data: { leaveBalance: used + 2 } });
    assert.equal((await call(`/hr/leaves/${a.body.id}/approve`, { method: "POST", cookie: tlA })).status, 201);
  } finally {
    await prisma.employee.update({ where: { id: employeeId }, data: { leaveBalance: e.leaveBalance } });
  }
});

test("the calendar, today's list and the monthly balances report with export (7.6); sales 403", async () => {
  const month = at(0).slice(0, 7);
  const cal = (await call(`/hr/leaves/calendar?month=${month}`, { cookie: basant })).body;
  assert.ok(cal.byDay[at(0)]?.some((x: { name: string }) => x.name.length > 0));
  const rep = (await call(`/hr/leaves/balances?month=${month}`, { cookie: basant })).body;
  const row = rep.rows.find((x: { employeeId: string }) => x.employeeId === employeeId);
  assert.ok(row.byType["سنوية"].month >= 1);
  assert.deepEqual(rep.types, ["سنوية"]); // «عارضة» and «مرضية» aren't in this report (16 Nov)
  // by dates: the day of the leave counts, a range before it doesn't; «من» after «لحد» is refused
  const on = (await call(`/hr/leaves/balances?from=${at(0)}&to=${at(2)}`, { cookie: basant })).body;
  assert.deepEqual([on.from, on.to], [at(0), at(2)]);
  assert.equal(on.rows.find((x: { employeeId: string }) => x.employeeId === employeeId).byType["سنوية"].month >= 1, true); // working days only, so a Friday inside doesn't count
  const before = (await call(`/hr/leaves/balances?from=${plus(1)}&to=${plus(2)}`, { cookie: basant })).body;
  assert.equal(before.rows.find((x: { employeeId: string }) => x.employeeId === employeeId).byType["سنوية"].month, 0);
  assert.equal((await call(`/hr/leaves/balances?from=${plus(3)}&to=${plus(2)}`, { cookie: basant })).status, 400);
  const x = await fetch(`${API}/hr/leaves/balances/export?month=${month}`, { headers: { cookie: basant } });
  assert.equal(x.status, 200);
  assert.equal((await call("/hr/leaves", { cookie: mohsen })).status, 403);
  // the TL sees his team's requests
  assert.ok((await call("/hr/leaves", { cookie: tlA })).body.some((l: { employeeId: string }) => l.employeeId === employeeId));
});

test("admin review: two requests sent at once can't both spend the last day; a request approved twice at once lands once", async () => {
  const e = await prisma.employee.findUniqueOrThrow({ where: { id: employeeId }, select: { leaveBalance: true } });
  const year = at(35).slice(0, 4);
  const held = (await prisma.leaveRequest.aggregate({ where: { employeeId, type: "سنوية", status: { in: ["PENDING_TL", "APPROVED_BY_TL", "CLOSED_BY_HR"] }, fromDay: { gte: new Date(`${year}-01-01`), lte: new Date(`${year}-12-31`) } }, _sum: { days: true } }))._sum.days ?? 0;
  await prisma.employee.update({ where: { id: employeeId }, data: { leaveBalance: held + 1 } }); // one day left
  try {
    const both = await Promise.all([35, 37].map((n) => call("/hr/leaves", { method: "POST", cookie: mohsen, body: { type: "سنوية", from: at(n), to: at(n) } })));
    assert.deepEqual(both.map((r) => r.status).sort(), [201, 400], JSON.stringify(both.map((r) => r.body)));
    const ok = both.find((r) => r.status === 201)!.body;
    const twice = await Promise.all([1, 2].map(() => call(`/hr/leaves/${ok.id}/approve`, { method: "POST", cookie: tlA })));
    assert.equal(twice.filter((r) => r.status === 201).length, 1, JSON.stringify(twice.map((r) => r.body)));
    assert.equal(await prisma.auditLog.count({ where: { entity: "LeaveRequest", entityId: ok.id, action: "approve" } }), 1);
  } finally {
    await prisma.employee.update({ where: { id: employeeId }, data: { leaveBalance: e.leaveBalance } });
  }
});

test("admin review: the sick-leave document is attached only when it's a finished upload, and opens for the TL and HR only", async () => {
  const me = (await prisma.user.findUniqueOrThrow({ where: { email: "mohamed.mohsen@places-egy.com" } })).id;
  const mk = (status: "READY" | "PENDING") => prisma.file.create({ data: { key: `e2e/${START.getTime()}-${status}.pdf`, name: "تقرير طبي.pdf", mime: "application/pdf", size: 10, status, uploadedById: me } });
  const [ready, pending] = await Promise.all([mk("READY"), mk("PENDING")]);
  try {
    assert.equal((await call("/hr/leaves", { method: "POST", cookie: mohsen, body: { type: "مرضية", from: plus(-30), to: plus(-30), documentId: pending.id } })).status, 400);
    const r = await call("/hr/leaves", { method: "POST", cookie: mohsen, body: { type: "مرضية", from: plus(-30), to: plus(-30), documentId: ready.id } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.hasDocument, true);
    const tl = await call(`/hr/leaves/${r.body.id}/document`, { cookie: tlA });
    assert.equal(tl.status, 200, JSON.stringify(tl.body));
    assert.ok(tl.body.url);
    assert.equal((await call(`/hr/leaves/${r.body.id}/document`, { cookie: basant })).status, 200);
    assert.equal((await call(`/hr/leaves/${r.body.id}/document`, { cookie: tlB })).status, 404); // another team's TL
    assert.equal((await call(`/hr/leaves/${r.body.id}/document`, { cookie: mohsen })).status, 403); // no hr: view
    assert.ok(await prisma.auditLog.findFirst({ where: { entity: "LeaveRequest", entityId: r.body.id, action: "download" } }));
  } finally {
    await prisma.leaveRequest.deleteMany({ where: { documentId: { in: [ready.id, pending.id] } } });
    await prisma.file.deleteMany({ where: { id: { in: [ready.id, pending.id] } } });
  }
});

test("client 29/11: a Thursday → Sunday leave is 2 days (Friday and Saturday off)", async () => {
  const r = await call("/hr/leaves", { method: "POST", cookie: mohsen, body: { type: "سنوية", from: at(25), to: at(28) } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.days, 2);
  assert.equal((await call(`/hr/leaves/${r.body.id}/reject`, { method: "POST", cookie: tlA, body: { reason: "e2e" } })).status, 201);
});

test("client 29/11: HR asks → HR can't approve her own → the Office Manager approves it in one step", async () => {
  const basantEmp = (await prisma.employee.findFirstOrThrow({ where: { user: { email: "hr.manager@places-egy.com" } } })).id;
  const r = await call("/hr/leaves", { method: "POST", cookie: basant, body: { type: "سنوية", from: at(42), to: at(42), reason: "e2e" } });
  try {
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.canDecide, null); // not hers to decide
    assert.equal((await call(`/hr/leaves/${r.body.id}/approve`, { method: "POST", cookie: basant })).status, 403);
    assert.equal((await call(`/hr/leaves/${r.body.id}/reject`, { method: "POST", cookie: basant, body: { reason: "e2e" } })).status, 403);
    assert.equal((await call(`/hr/leaves/${r.body.id}/approve`, { method: "POST", cookie: tlA })).status, 403); // a TL with hr: approve
    assert.equal((await call(`/hr/leaves/${r.body.id}/approve`, { method: "POST", cookie: mohsen })).status, 403); // no hr permission at all
    // Nancy has no «hr» permission: she sees only HR's own requests, on her profile
    assert.equal((await call("/hr/leaves", { cookie: nancy })).status, 403);
    const waiting = (await call("/hr/leaves/office", { cookie: nancy })).body;
    assert.equal(waiting.find((l: { id: string }) => l.id === r.body.id)?.canDecide, "office");
    assert.ok(!waiting.some((l: { employeeId: string }) => l.employeeId === employeeId)); // nobody else's
    assert.deepEqual((await call("/hr/leaves/office", { cookie: basant })).body, []);
    const ok = await call(`/hr/leaves/${r.body.id}/approve`, { method: "POST", cookie: nancy });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal(ok.body.status, "CLOSED_BY_HR");
    const nancyId = (await prisma.user.findUniqueOrThrow({ where: { email: "nancy.eslam@places-egy.com" } })).id;
    const row = await prisma.leaveRequest.findUniqueOrThrow({ where: { id: r.body.id } });
    assert.deepEqual([row.tlUserId, row.hrUserId], [nancyId, nancyId]);
    assert.ok(await prisma.auditLog.findFirst({ where: { entity: "LeaveRequest", entityId: r.body.id, action: "close", userId: nancyId } }));
    assert.equal((await call(`/hr/leaves/${r.body.id}/approve`, { method: "POST", cookie: basant })).status, 403); // nothing left to decide
  } finally {
    if (r.body?.id) {
      await prisma.auditLog.deleteMany({ where: { entityId: r.body.id } });
      await prisma.leaveRequest.deleteMany({ where: { id: r.body.id } });
    }
    await cleanLeaveNotices(basantEmp, START);
  }
});
