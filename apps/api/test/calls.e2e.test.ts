/**
 * Client 2/12 «الكولز» against the real API: a salesperson asks for a sheet, Manar answers with numbers and they land in
 * HIS Calls; an action on a row is one call that day (two the same day = 1); his own sheet waits for Heba (Operations)
 * and shows once approved; a lead Heba sends him from the Taken back is under «Draft leads» and a comment on it counts a
 * call; the Teams table «Calls», «مكالماتي» and the KPI's source (LeadCall) all see the same number. Another team's
 * salesperson and TL never see his rows. People: a member of Mostafa Ezzat's team (sales), Mahmoud Ali's team (other).
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import type { CallsPage, TlDashboard } from "@places/contracts";
import { API, call, mark, session } from "./helpers.ts";

const T = `CALLS${Date.now().toString(36)}`;
const STARTED = new Date();
const TL_A = "moustafa.ezzat@places-egy.com", TL_B = "mahmoud.ali@places-egy.com", MANAR = "manarahmed@places-egy.com", HEBA = "hebasalah@places-egy.com";
let sales: string, other: string, tlA: string, tlB: string, manar: string, heba: string;
let me: { id: string; userId: string }, otherEmp: { id: string };
let requestId = "", draftLeadId = "", skipTurns: number | undefined;
const sheetIds: string[] = [];

const member = (tlEmail: string) => prisma.employee.findFirstOrThrow({
  where: { teamLeader: { user: { email: tlEmail } }, user: { status: "ACTIVE", roles: { some: { role: { key: "sales" } } } } },
  select: { id: true, userId: true, user: { select: { email: true } } }, orderBy: { name: "asc" },
});

before(async () => {
  mark(T);
  const [a, b] = await Promise.all([member(TL_A), member(TL_B)]);
  me = { id: a.id, userId: a.userId! };
  otherEmp = { id: b.id };
  [sales, other, tlA, tlB, manar, heba] = await Promise.all([a.user!.email, b.user!.email, TL_A, TL_B, MANAR, HEBA].map((e) => session(e)));
  const routing = (await prisma.setting.findUnique({ where: { key: "routing" } }))?.value as { skipTurns?: Record<string, number> } | undefined;
  skipTurns = routing?.skipTurns?.[me.id];
  // a lead the system took back from someone else, waiting in the Taken back
  draftLeadId = (await prisma.lead.create({ data: {
    code: `L-${T}`, name: `${T} درافت`, phones: [], area: "التجمع", type: "Rent", channel: "Facebook", stage: "INTERESTED", qualified: true,
    assignedToId: null, draft: "draft", createdById: "e2e", drafts: { create: { kind: "draft", stage: "INTERESTED", fromId: otherEmp.id, days: 7 } },
  } })).id;
});

after(async () => {
  const sheets = await prisma.callSheet.findMany({ where: { OR: [{ id: { in: sheetIds } }, { title: { startsWith: T } }] }, select: { id: true, rows: { select: { id: true, leadId: true } } } });
  const rows = sheets.flatMap((s) => s.rows), leads = [draftLeadId, ...rows.flatMap((r) => (r.leadId ? [r.leadId] : []))];
  await prisma.leadCall.deleteMany({ where: { OR: [{ callRowId: { in: rows.map((r) => r.id) } }, { leadId: { in: leads } }] } });
  await prisma.auditLog.deleteMany({ where: { OR: [{ entityId: { in: [...sheets.map((s) => s.id), ...rows.map((r) => r.id), ...leads, requestId] } }, { module: "calls", at: { gte: STARTED }, userId: me.userId }] } });
  await prisma.callSheet.deleteMany({ where: { id: { in: sheets.map((s) => s.id) } } });
  await prisma.lead.deleteMany({ where: { id: { in: leads } } });
  const req = requestId ? await prisma.listRequest.findUnique({ where: { id: requestId }, select: { ticketId: true } }) : null;
  if (requestId) await prisma.listRequest.deleteMany({ where: { id: requestId } });
  if (req?.ticketId) await prisma.ticket.deleteMany({ where: { id: req.ticketId } });
  await prisma.notification.deleteMany({ where: { OR: [{ text: { contains: T } }, { link: { contains: draftLeadId } }] } });
  await prisma.$executeRaw`UPDATE "system"."Setting" SET "value" = jsonb_set("value", ARRAY['skipTurns', ${me.id}], ${JSON.stringify(skipTurns ?? 0)}::jsonb) WHERE "key" = 'routing'`;
  await prisma.$disconnect();
});

const page = async (cookie: string, q = "") => {
  const r = await call(`/calls${q}`, { cookie });
  assert.equal(r.status, 200, `${q} → ${r.status} ${JSON.stringify(r.body)}`);
  return r.body as CallsPage;
};
const callsLogged = () => prisma.leadCall.count({ where: { byUserId: me.userId, at: { gte: STARTED } } });
const teamsCalls = async () => {
  const r = await call("/dashboard/tl?period=month", { cookie: tlA });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return (r.body as TlDashboard).teams[0]!.members.find((m) => m.employeeId === me.id)!.calls ?? 0;
};
const act = (cookie: string, rowId: string, body: object) => call(`/calls/rows/${rowId}/action`, { method: "POST", cookie, body });

test("client 2/12 · deny by default: the inventory team has no Calls page; a salesperson can't open the approvals", async () => {
  assert.equal((await call("/calls", { cookie: manar })).status, 403);
  assert.equal((await call("/calls?tab=approvals", { cookie: sales })).status, 403);
  assert.equal((await call("/calls")).status, 401);
});

test("client 2/12 · a salesperson asks for a sheet; Manar sends numbers → they are rows in HIS Calls", async () => {
  const asked = await call("/inventory/list-requests", { method: "POST", cookie: sales, body: { text: `${T} شيت District 5` } });
  assert.equal(asked.status, 201, JSON.stringify(asked.body));
  requestId = (asked.body as { id: string }).id;
  // Manar reads her Excel (the number column by its header), then sends it
  const form = new FormData();
  form.append("file", new Blob(["الموبايل,الاسم,الشركة\n01001112223,سامي,سوديك\n01001112224,منى,\nمش رقم,x,\n"], { type: "text/csv" }), "d5.csv");
  const parsed = await fetch(`${API}/inventory/list-requests/parse-numbers`, { method: "POST", body: form, headers: { cookie: manar } });
  assert.equal(parsed.status, 200);
  const lines = await parsed.json() as { rows: { phone: string; name: string | null; company: string | null }[]; bad: number[] };
  assert.deepEqual(lines.rows.map((r) => r.phone), ["01001112223", "01001112224"]);
  assert.deepEqual(lines.bad, [4]);
  assert.equal((await call(`/inventory/list-requests/${requestId}/numbers`, { method: "POST", cookie: sales, body: { title: `${T} D5`, rows: lines.rows } })).status, 403, "only the inventory team sends");
  const sent = await call(`/inventory/list-requests/${requestId}/numbers`, { method: "POST", cookie: manar, body: { title: `${T} D5`, channel: "Facebook", rows: lines.rows } });
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  sheetIds.push((sent.body as { id: string }).id);
  assert.ok((await prisma.listRequest.findUniqueOrThrow({ where: { id: requestId } })).doneAt, "the request is settled");
  assert.equal((await call(`/inventory/list-requests/${requestId}/numbers`, { method: "POST", cookie: manar, body: { title: `${T} again`, rows: lines.rows } })).status, 400, "sent once");

  const d = await page(sales);
  const sheet = d.sheets.find((s) => s.id === sheetIds[0])!;
  assert.deepEqual([sheet.title, sheet.done, sheet.total, sheet.status, sheet.source], [`${T} D5`, 0, 2, "approved", "inventory"]);
  const rows = d.rows!.items.filter((r) => r.sheetId === sheetIds[0]);
  assert.deepEqual(rows.map((r) => [r.phone, r.name, r.company, r.mine]), [["01001112223", "سامي", "سوديك", true], ["01001112224", "منى", null, true]]);
  assert.ok(await prisma.notification.findFirst({ where: { userId: me.userId, text: { contains: `${T} D5` } } }), "he is told");
});

test("client 2/12 · an action is one call that day: two actions on the same row = 1; the Teams table and «مكالماتي» count it", async () => {
  const [logged, teams, mine] = [await callsLogged(), await teamsCalls(), ((await call("/leads/calls/mine", { cookie: sales })).body as { count: number }).count];
  const rows = (await page(sales, `?sheetId=${sheetIds[0]}`)).rows!.items;
  const [r1, r2] = [rows[0]!, rows[1]!];
  assert.equal(r1.countsToday, true);
  assert.deepEqual((await act(sales, r1.id, { outcome: "no_answer" })).body, { counted: true });
  assert.deepEqual((await act(sales, r1.id, { outcome: "answered", comment: "هيكلمني بكرة" })).body, { counted: false }, "same row, same day");
  assert.equal((await act(sales, r2.id, {})).status, 400, "an outcome or a comment");
  assert.equal(await callsLogged(), logged + 1);
  assert.equal(await teamsCalls(), teams + 1, "the Teams table «Calls»");
  assert.equal(((await call("/leads/calls/mine", { cookie: sales })).body as { count: number }).count, mine + 1, "«مكالماتي»");
  const after = await page(sales, `?sheetId=${sheetIds[0]}`);
  assert.equal(after.today >= 1, true);
  assert.deepEqual(after.sheets.find((s) => s.id === sheetIds[0])!.done, 1);
  const row = after.rows!.items.find((r) => r.id === r1.id)!;
  assert.deepEqual([row.outcome, row.comment, row.countsToday], ["answered", "هيكلمني بكرة", false]);
  // «لسه» / «اتعمل»
  assert.deepEqual((await page(sales, `?sheetId=${sheetIds[0]}&status=done`)).rows!.items.map((r) => r.id), [r1.id]);
  assert.deepEqual((await page(sales, `?sheetId=${sheetIds[0]}&status=todo`)).rows!.items.map((r) => r.id), [r2.id]);
  // the next Cairo day, the same row counts again (the once key is per day)
  const yesterday = `row:${r2.id}:2020-01-01`;
  await prisma.leadCall.create({ data: { callRowId: r2.id, byUserId: me.userId, at: new Date("2020-01-01T10:00:00Z"), once: yesterday } });
  assert.deepEqual((await act(sales, r2.id, { outcome: "not_interested" })).body, { counted: true });
});

test("client 2/12 · his rows are his: another team's salesperson and TL don't see or work them; his TL does", async () => {
  const rowId = (await page(sales, `?sheetId=${sheetIds[0]}`)).rows!.items[0]!.id;
  assert.equal((await act(other, rowId, { outcome: "answered" })).status, 404);
  assert.equal((await page(other, `?sheetId=${sheetIds[0]}`)).rows!.items.length, 0);
  assert.ok(!(await page(other)).sheets.some((s) => s.id === sheetIds[0]));
  assert.ok(!(await page(tlB)).sheets.some((s) => s.id === sheetIds[0]), "another team's TL");
  const tl = await page(tlA, `?ownerId=${me.id}`);
  assert.ok(tl.sheets.some((s) => s.id === sheetIds[0]), "his TL sees his team's");
  assert.ok(tl.people.some((p) => p.id === me.id));
  assert.ok(tl.rows!.items.every((r) => !r.mine));
  assert.equal((await act(tlA, rowId, { outcome: "answered" })).status, 404, "only the owner works his rows");
  assert.ok((await page(heba)).sheets.some((s) => s.id === sheetIds[0]), "Operations see all");
});

test("client 2/12 · «زوّد بنفسك»: his own sheet waits for Heba; refused with a reason, or approved and then in his Calls", async () => {
  const rows = [{ phone: "01001112225", name: "هاني" }, { phone: "01001112226" }];
  assert.equal((await call("/calls/sheets", { method: "POST", cookie: sales, body: { title: `${T} own`, rows: [] } })).status, 400);
  const made = await call("/calls/sheets", { method: "POST", cookie: sales, body: { title: `${T} own`, rows } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const id = (made.body as { id: string }).id;
  sheetIds.push(id);
  const own = await page(sales, "?tab=own");
  assert.equal(own.sheets.find((s) => s.id === id)!.status, "pending");
  assert.ok(!own.rows!.items.some((r) => r.sheetId === id), "its rows wait");
  assert.equal((await call(`/calls/sheets/${id}/decide`, { method: "POST", cookie: sales, body: { approve: true } })).status, 403);
  const waiting = await page(heba, "?tab=approvals");
  assert.ok(waiting.sheets.some((s) => s.id === id) && waiting.pending >= 1);
  const hebaId = (await prisma.user.findUniqueOrThrow({ where: { email: HEBA }, select: { id: true } })).id;
  assert.ok(await prisma.notification.findFirst({ where: { userId: hebaId, event: "calls.approval", link: { contains: id } } }), "Operations are told");
  assert.ok((await page(heba, `?tab=approvals&sheetId=${id}`)).rows!.items.length === 2, "Heba looks into it");
  assert.equal((await call(`/calls/sheets/${id}/decide`, { method: "POST", cookie: heba, body: { approve: false } })).status, 400, "a refusal needs its reason");
  assert.equal((await call(`/calls/sheets/${id}/decide`, { method: "POST", cookie: heba, body: { approve: true } })).status, 204);
  assert.equal((await call(`/calls/sheets/${id}/decide`, { method: "POST", cookie: heba, body: { approve: false, reason: "x" } })).status, 400, "decided once");
  const mine = await page(sales, `?tab=own&sheetId=${id}`);
  assert.equal(mine.sheets.find((s) => s.id === id)!.status, "approved");
  assert.equal(mine.rows!.items.length, 2);
  assert.ok(await prisma.notification.findFirst({ where: { userId: me.userId, text: { contains: `${T} own` }, event: "calls.decided" } }), "he hears the decision");

  // another one refused: it stays out of his Calls with Heba's reason
  const no = ((await call("/calls/sheets", { method: "POST", cookie: sales, body: { title: `${T} refused`, rows } })).body as { id: string }).id;
  sheetIds.push(no);
  assert.equal((await call(`/calls/sheets/${no}/decide`, { method: "POST", cookie: heba, body: { approve: false, reason: "أرقام قديمة" } })).status, 204);
  const s = (await page(sales, "?tab=own")).sheets.find((x) => x.id === no)!;
  assert.deepEqual([s.status, s.reason], ["rejected", "أرقام قديمة"]);
});

test("client 2/12 · «حوّله ليد»: the row becomes a lead with its number; the row keeps it and counts the day's call", async () => {
  const row = (await page(sales, `?tab=own&sheetId=${sheetIds[1]}`)).rows!.items.find((r) => r.phone === "01001112225")!;
  const post = () => call(`/calls/rows/${row.id}/lead`, { method: "POST", cookie: sales, body: { name: `${T} هاني`, phones: [row.phone], area: "التجمع", type: "Rent", channel: "Facebook" } });
  // a double click: one lead; the other press is refused (no second lead, no duplicate for Operations to decide)
  const [x, y] = await Promise.all([post(), post()]);
  assert.deepEqual([x.status, y.status].sort(), [201, 400], JSON.stringify([x.body, y.body]));
  const r = x.status === 201 ? x : y;
  assert.equal(await prisma.lead.count({ where: { phones: { has: row.phone }, archivedAt: null } }), 1);
  assert.equal(await prisma.leadDuplicate.count({ where: { leadId: (r.body as { id: string }).id } }), 0);
  const lead = await prisma.lead.findUniqueOrThrow({ where: { id: (r.body as { id: string }).id }, select: { phones: true, assignedToId: true } });
  assert.deepEqual(lead.phones, ["01001112225"]);
  const after = (await page(sales, `?tab=own&sheetId=${sheetIds[1]}`)).rows!.items.find((x) => x.id === row.id)!;
  assert.deepEqual([after.leadId, after.outcome, after.countsToday], [(r.body as { id: string }).id, "interested", false]);
});

test("client 2/12 · Draft leads: Heba sends him a lead from the Taken back; a comment on it counts one call a day", async () => {
  const draft = await prisma.leadDraft.findFirstOrThrow({ where: { leadId: draftLeadId }, select: { id: true } });
  const sent = await call(`/leads/drafts/${draft.id}/decide`, { method: "POST", cookie: heba, body: { to: me.id } });
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  const before = (await page(sales, "?tab=drafts")).drafts!.find((x) => x.leadId === draftLeadId)!;
  assert.equal(before.done, false);
  const [logged, teams] = [await callsLogged(), await teamsCalls()];
  for (const text of ["كلمته", "هيرد عليا"]) assert.equal((await call(`/leads/${draftLeadId}/comments`, { method: "POST", cookie: sales, body: { text } })).status, 201);
  assert.equal(await callsLogged(), logged + 1, "two comments the same day = 1");
  assert.equal(await teamsCalls(), teams + 1);
  assert.equal((await page(sales, "?tab=drafts&status=done")).drafts!.some((x) => x.leadId === draftLeadId), true);
  assert.equal((await page(other, "?tab=drafts")).drafts!.some((x) => x.leadId === draftLeadId), false, "another salesperson");
  assert.equal((await page(tlA, "?tab=drafts")).drafts!.some((x) => x.leadId === draftLeadId), true, "his TL");
});

test("client 14/12 · Draft leads: a call / feedback from the Calls page counts; «حوّلها لليدز بتاعتي» moves it to his leads, kept as history", async () => {
  const leadsTab = async () => ((await call(`/leads?pageSize=100&q=${encodeURIComponent(T)}`, { cookie: sales })).body as { items: { id: string }[] }).items.some((l) => l.id === draftLeadId);
  assert.equal(await leadsTab(), false, "waits in the Draft leads, not in his leads");
  assert.equal((await call(`/calls/drafts/${draftLeadId}/action`, { method: "POST", cookie: sales, body: { outcome: "no_answer", feedback: `${T} مردش` } })).status, 204);
  assert.ok(await prisma.leadActivity.findFirst({ where: { leadId: draftLeadId, text: { contains: "مردش" } } }));
  assert.equal((await call(`/calls/drafts/${draftLeadId}/move`, { method: "POST", cookie: other, body: {} })).status, 404, "not his");
  assert.equal((await call(`/calls/drafts/${draftLeadId}/move`, { method: "POST", cookie: sales, body: {} })).status, 200);
  assert.equal(await leadsTab(), true, "now in his leads");
  assert.equal((await page(sales, "?tab=drafts")).drafts!.some((x) => x.leadId === draftLeadId), false);
  assert.ok((await page(sales, "?tab=drafts&status=history")).drafts!.find((x) => x.leadId === draftLeadId)?.movedAt);
  assert.equal((await call(`/calls/drafts/${draftLeadId}/move`, { method: "POST", cookie: sales, body: {} })).status, 404, "once");
});

test("client 14/12 · «+ رقم»: any of number / name / company, shown at once; a whole sheet still waits for «الكولز: يوافق»", async () => {
  assert.equal((await call("/calls/quick", { method: "POST", cookie: sales, body: {} })).status, 400);
  assert.equal((await call("/calls/quick", { method: "POST", cookie: sales, body: { company: `${T} شركة` } })).status, 201);
  const own = await page(sales, "?tab=own");
  const row = own.rows!.items.find((r) => r.company === `${T} شركة`)!;
  assert.ok(row, "shows at once");
  assert.equal(row.phone, "");
  const sheet = await prisma.callRow.findUniqueOrThrow({ where: { id: row.id }, select: { sheetId: true } });
  sheetIds.push(sheet.sheetId);
});

test("client 14/12 · From inventory: Manar sends Not Active rows; he answers like Marwa; the row takes it at once (Nancy 16/12: no review)", async () => {
  const sheet = await prisma.notActiveSheet.create({ data: { name: `${T} NA`, columns: ["Number", "Name"], numberBy: "Number", dedupeBy: ["Number"],
    rows: { create: [{ data: { Number: "01001112223", Name: `${T} مالك` }, dedupeKey: "01001112223" }] } }, select: { id: true, rows: { select: { id: true } } } });
  const naRow = sheet.rows[0]!.id;
  try {
    assert.equal((await call("/calls/send/notactive", { method: "POST", cookie: sales, body: { to: me.id, title: `${T} inv`, ids: [naRow] } })).status, 403);
    const sent = await call("/calls/send/notactive", { method: "POST", cookie: manar, body: { to: me.id, title: `${T} inv`, ids: [naRow] } });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    sheetIds.push((sent.body as { id: string }).id);
    const row = (await page(sales, `?tab=inventory&sheetId=${(sent.body as { id: string }).id}`)).rows!.items[0]!;
    assert.deepEqual([row.fromInventory, row.phone, row.name], [true, "01001112223", `${T} مالك`]);
    assert.equal((await call(`/calls/rows/${row.id}/result`, { method: "POST", cookie: sales, body: { result: "Not True" } })).status, 400, "Not True needs its feedback");
    const logged = await callsLogged();
    assert.equal((await call(`/calls/rows/${row.id}/result`, { method: "POST", cookie: sales, body: { result: "Not True", feedback: `${T} اتباعت` } })).status, 200);
    assert.equal(await callsLogged(), logged + 1, "a call");
    const after = await prisma.notActiveRow.findUniqueOrThrow({ where: { id: naRow } });
    assert.equal(after.status, "Not True", "in the Not Active at once");
    assert.match(after.feedback ?? "", /اتباعت/);
    assert.equal((await call("/calls/reviews", { cookie: manar })).status, 404, "«مراجعة منار» is gone");
    assert.equal((await call(`/calls?tab=reviews`, { cookie: sales })).status, 400);
    // a later answer on the same number updates the same row
    assert.equal((await call(`/calls/rows/${row.id}/result`, { method: "POST", cookie: sales, body: { result: "No Answer" } })).status, 200);
    assert.equal((await prisma.notActiveRow.findUniqueOrThrow({ where: { id: naRow } })).status, "No Answer");
  } finally {
    await prisma.notActiveSheet.delete({ where: { id: sheet.id } });
  }
});

test("client 14/12 · the date filter: calls in the period for the salesperson picked", async () => {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
  const p = await page(tlA, `?tab=own&ownerId=${me.id}&from=${today}&to=${today}`);
  assert.ok((p.periodCalls ?? 0) >= 2, String(p.periodCalls));
  assert.equal((await page(tlA, `?tab=own&from=2099-01-01&to=2099-01-02&ownerId=${me.id}`)).periodCalls, 0);
});

test("client 14/12 · Manar's picker: the salespeople, for her only", async () => {
  const r = await call("/calls/sellers", { cookie: manar });
  assert.equal(r.status, 200);
  assert.ok((r.body as { id: string }[]).some((s) => s.id === me.id));
  assert.equal((await call("/calls/sellers", { cookie: sales })).status, 403);
});

test("client 16/12 «افتحها للكل»: anyone on the Calls page adds a number, uploads a sheet and asks the inventory for one — Operations here", async (t) => {
  assert.equal((await call("/calls/quick", { method: "POST", cookie: heba, body: { company: `${T} شركة أوبريشن` } })).status, 201);
  const quick = await prisma.callRow.findFirstOrThrow({ where: { company: `${T} شركة أوبريشن` }, select: { sheetId: true } });
  sheetIds.push(quick.sheetId);
  const own = await call("/calls/sheets", { method: "POST", cookie: heba, body: { title: `${T} ops`, rows: [{ phone: "01001234598", name: `${T} عميل` }] } });
  assert.equal(own.status, 201, JSON.stringify(own.body));
  const asked = await call("/inventory/list-requests", { method: "POST", cookie: heba, body: { text: `${T} شيت للأوبريشن` } });
  assert.equal(asked.status, 201, JSON.stringify(asked.body));
  t.after(async () => {
    const r = await prisma.listRequest.findUnique({ where: { id: asked.body.id }, select: { ticketId: true } });
    await prisma.listRequest.deleteMany({ where: { id: asked.body.id } });
    if (r?.ticketId) await prisma.ticket.deleteMany({ where: { id: r.ticketId } });
  });
});
