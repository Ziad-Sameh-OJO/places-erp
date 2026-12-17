/**
 * 1.2 leads list (M-01) against the real API and database: the data scope is in the query, and the toolbar filters.
 * Team D: Abdallah Sleem (TL) and Mohamed Mohsen. Mahmoud Ali leads another team. Heba Salah is operations; Basant is HR.
 */
import { before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { call, cleanup, mark, session } from "./helpers.ts";

const stamp = String(Date.now());
mark(stamp);
let mohsen: string, tl: string, ops: string, hr: string;
const code = (n: number) => `L-E2E${stamp}${n}`;

before(async () => {
  [mohsen, tl, ops, hr] = await Promise.all(["mohamed.mohsen@places-egy.com", "abdallah.sleem@places-egy.com", "hebasalah@places-egy.com", "hr.manager@places-egy.com"].map((e) => session(e)));
  const emp = async (email: string) => (await prisma.employee.findFirstOrThrow({ where: { user: { email } } })).id;
  const mohsenId = await emp("mohamed.mohsen@places-egy.com");
  const teammate = (await prisma.employee.findFirstOrThrow({ where: { teamLeaderId: await emp("abdallah.sleem@places-egy.com"), id: { not: mohsenId } } })).id;
  const otherTeam = (await prisma.employee.findFirstOrThrow({ where: { teamLeaderId: await emp("mahmoud.ali@places-egy.com") } })).id;
  const lead = (n: number, assignedToId: string | null, extra: object = {}) => ({
    code: code(n), name: `E2E ${stamp} عميل ${n}`, phones: [`0100${stamp.slice(-7)}${n}`], area: "التجمع الخامس", type: "Rent",
    channel: "Facebook", assignedToId, createdById: "e2e", ...extra,
  });
  await prisma.lead.createMany({ data: [
    lead(1, mohsenId, { stage: "INTERESTED", qualified: true }),
    lead(2, teammate, { createdAt: new Date("2026-03-10T22:30:00Z") }), // 00:30 on 11 March in Cairo
    lead(3, otherTeam, { channel: "Instagram" }),
    lead(4, null),
  ] });
  // creating leads with assignToId uses up Mohsen's next turn (Q2): only his count is put back afterwards
  mohsenEmployee = mohsenId;
  savedSkips = ((await prisma.setting.findUnique({ where: { key: "routing" } }))?.value as { skipTurns?: Record<string, number> } | undefined)?.skipTurns?.[mohsenId] ?? 0;
});
cleanup(async () => {
  await prisma.lead.deleteMany({ where: { code: { startsWith: `L-E2E${stamp}` } } });
  // only Mohsen's skipped turns, in one statement: the rotation tests (1.12 / 1.13) move other cursors meanwhile
  await prisma.$executeRaw`UPDATE "system"."Setting" SET "value" = jsonb_set("value", ARRAY['skipTurns', ${mohsenEmployee}], to_jsonb(${savedSkips}::int)) WHERE "key" = 'routing' AND "value" ? 'skipTurns'`;
  await prisma.$disconnect();
});
let savedSkips = 0, mohsenEmployee = "";

const codes = async (cookie: string, query = "") => {
  const r = await call(`/leads?q=${encodeURIComponent(`E2E ${stamp}`)}&pageSize=100${query}`, { cookie });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.items.map((l: { code: string }) => l.code).sort();
};

test("data scope: sales see their own, the TL their team, operations everything; HR 403", async () => {
  assert.deepEqual(await codes(mohsen), [code(1)]);
  assert.deepEqual(await codes(tl), [code(1), code(2)]);
  assert.deepEqual(await codes(ops), [code(1), code(2), code(3), code(4)]);
  assert.equal((await call("/leads", { cookie: hr })).status, 403);
});

test("a row has what the list shows (stage name, salesperson name), not the whole record", async () => {
  const r = await call(`/leads?q=${code(1).toLowerCase()}`, { cookie: ops }); // the code in any case
  const row = r.body.items[0];
  assert.equal(r.body.total, 1);
  assert.equal(row.stage, "Interested");
  assert.equal(row.assignedTo.name, "Mohamed Mohsen");
  assert.equal(row.createdById, undefined);
});

test("filters: stage, qualified=false, channel, search by mobile, unassigned salesperson", async () => {
  assert.deepEqual(await codes(ops, "&stage=Interested"), [code(1)]);
  assert.deepEqual(await codes(ops, "&qualified=false"), [code(2), code(3), code(4)]); // "false" means false
  assert.deepEqual(await codes(ops, "&qualified=true"), [code(1)]);
  assert.deepEqual(await codes(ops, "&channel=Instagram"), [code(3)]);
  const byPhone = await call(`/leads?q=0100-${stamp.slice(-7)}3`, { cookie: ops });
  assert.deepEqual(byPhone.body.items.map((l: { code: string }) => l.code), [code(3)]);
  // a salesperson searching someone else's mobile finds nothing: the scope is in the query
  assert.equal((await call(`/leads?q=0100${stamp.slice(-7)}3`, { cookie: mohsen })).body.total, 0);
});

test("dates are Cairo days with both ends included", async () => {
  assert.deepEqual(await codes(ops, "&from=2026-03-11&to=2026-03-11"), [code(2)]);
  assert.deepEqual(await codes(ops, "&to=2026-03-10"), []);
  assert.equal((await call("/leads?from=2026-03-12&to=2026-03-11", { cookie: ops })).status, 400);
  assert.equal((await call("/leads?qualified=maybe", { cookie: ops })).status, 400);
  // impossible days are refused, not a 500
  for (const d of ["2026-13-45", "2026-02-30"]) assert.equal((await call(`/leads?from=${d}`, { cookie: ops })).status, 400);
});

test("pagination: newest first, pages don't overlap", async () => {
  const p1 = (await call(`/leads?q=${encodeURIComponent(`E2E ${stamp}`)}&pageSize=2&page=1`, { cookie: ops })).body;
  const p2 = (await call(`/leads?q=${encodeURIComponent(`E2E ${stamp}`)}&pageSize=2&page=2`, { cookie: ops })).body;
  assert.equal(p1.total, 4);
  assert.equal(p2.items.length, 2);
  const all = [...p1.items, ...p2.items].map((l: { code: string }) => l.code);
  assert.equal(new Set(all).size, 4);
  assert.equal(all.at(-1), code(2)); // the oldest (March) comes last
});

test("0.15 sort by a column in the API, across pages; the scope still holds; an unknown column is 400", async () => {
  const page = async (cookie: string, n: number, s: string) =>
    (await call(`/leads?q=${encodeURIComponent(`E2E ${stamp}`)}&pageSize=2&page=${n}${s}`, { cookie })).body.items.map((l: { code: string }) => l.code);
  assert.deepEqual([...await page(ops, 1, "&sort=name&dir=desc"), ...await page(ops, 2, "&sort=name&dir=desc")], [code(4), code(3), code(2), code(1)]);
  assert.deepEqual([...await page(ops, 1, "&sort=name"), ...await page(ops, 2, "&sort=name")], [code(1), code(2), code(3), code(4)]);
  assert.equal((await page(ops, 1, "&sort=channel&dir=desc"))[0], code(3)); // Instagram after Facebook
  assert.deepEqual(await page(mohsen, 1, "&sort=name&dir=desc"), [code(1)]);
  assert.equal((await call("/leads?sort=phones", { cookie: ops })).status, 400);
  assert.equal((await call("/leads?sort=name&dir=up", { cookie: ops })).status, 400);
  assert.equal((await call("/leads?sort=name", { cookie: hr })).status, 403);
});

/* ---------------- 1.3 lead details · Activity · comments ---------------- */

const idOf = async (n: number) => (await prisma.lead.findUniqueOrThrow({ where: { code: code(n) } })).id;
let nancy: string; // Office Manager: leads «view» only
let apiLeadId: string | undefined;
before(async () => { nancy = await session("nancy.eslam@places-egy.com"); });
cleanup(async () => { if (apiLeadId) await prisma.lead.delete({ where: { id: apiLeadId } }).catch(() => {}); });

test("details: in scope 200 with the drawer's fields; out of scope 404 (not 403); no leads permission 403", async () => {
  const r = await call(`/leads/${await idOf(1)}`, { cookie: mohsen });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.code, code(1));
  assert.equal(r.body.stage, "Interested");
  assert.equal(r.body.assignedTo.name, "Mohamed Mohsen");
  assert.ok(Array.isArray(r.body.activities));
  assert.equal(r.body.createdById, undefined);
  assert.equal(r.body.post, null); // the drawer's «البوست اللي جابه»

  assert.equal((await call(`/leads/${await idOf(2)}`, { cookie: tl })).status, 200);   // a teammate's lead
  assert.equal((await call(`/leads/${await idOf(3)}`, { cookie: mohsen })).status, 404); // another team's
  assert.equal((await call(`/leads/${await idOf(3)}`, { cookie: tl })).status, 404);
  assert.equal((await call(`/leads/${await idOf(3)}`, { cookie: ops })).status, 200);   // operations see all
  assert.equal((await call("/leads/no-such-lead", { cookie: ops })).status, 404);
  assert.equal((await call(`/leads/${await idOf(1)}`, { cookie: hr })).status, 403);
});

test("comment: goes on top of the Activity with who and when, stops the SLA clock once, and is audited", async () => {
  const id = await idOf(1);
  const r = await call(`/leads/${id}/comments`, { method: "POST", cookie: mohsen, body: { text: "  كلمته وهيبعت الميزانية  " } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const [top] = r.body.activities;
  assert.equal(top.kind, "comment");
  assert.equal(top.text, "كلمته وهيبعت الميزانية"); // trimmed
  assert.equal(top.by.name, "Mohamed Mohsen");
  assert.equal(r.body.touched, true);
  const firstAction = r.body.firstActionAt;
  assert.ok(firstAction);

  const again = await call(`/leads/${id}/comments`, { method: "POST", cookie: mohsen, body: { text: "متابعة" } });
  assert.equal(again.body.firstActionAt, firstAction); // the first action stays the first
  assert.equal(again.body.activities.length, r.body.activities.length + 1);

  const audit = await prisma.auditLog.findFirst({ where: { module: "leads", action: "comment", entityId: top.id } });
  assert.ok(audit);
});

test("comment: empty is 400, view-only is 403, someone else's lead is 404", async () => {
  assert.equal((await call(`/leads/${await idOf(1)}/comments`, { method: "POST", cookie: mohsen, body: { text: "   " } })).status, 400);
  assert.equal((await call(`/leads/${await idOf(1)}`, { cookie: nancy })).status, 200); // she can read it…
  assert.equal((await call(`/leads/${await idOf(1)}/comments`, { method: "POST", cookie: nancy, body: { text: "x" } })).status, 403); // …not write
  assert.equal((await call(`/leads/${await idOf(3)}/comments`, { method: "POST", cookie: mohsen, body: { text: "x" } })).status, 404);
});

test("a new lead's Activity starts with who entered it and who it went to (demo wording)", async () => {
  const mohsenId = (await prisma.employee.findFirstOrThrow({ where: { user: { email: "mohamed.mohsen@places-egy.com" } } })).id;
  const created = await call("/leads", { method: "POST", cookie: ops, body: {
    name: "عميل تجربة التفاصيل", phones: [`015${stamp.slice(-8)}`], area: "التجمع الخامس", type: "Rent", channel: "Facebook",
    assignToId: mohsenId, note: "عايز مكتب قريب من التسعين",
  } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  apiLeadId = created.body.id;
  const r = await call(`/leads/${apiLeadId}`, { cookie: mohsen });
  const texts = r.body.activities.map((a: { text: string }) => a.text);
  assert.ok(texts.includes("اتعمل بواسطة Heba Salah · اتوزع لـ Mohamed Mohsen"), JSON.stringify(texts));
  assert.ok(!texts.includes("عايز مكتب قريب من التسعين")); // the note is the Overview's quote, not a comment: a hidden note stays hidden (M-09)
  assert.equal(r.body.note, "عايز مكتب قريب من التسعين");
  assert.equal(r.body.firstActionAt, null); // entering a lead isn't the salesperson's action
});

test("choosing the salesperson by hand is Operations': a salesperson can't, and the id must be someone in the rotation", async () => {
  const body = (n: number, assignToId: string) => ({ name: `E2E-H ${stamp} ${n}`, phones: [`011${stamp.slice(-7)}${n}`], area: "التجمع الخامس", type: "Rent", channel: "Facebook", assignToId });
  const tlId = (await prisma.employee.findFirstOrThrow({ where: { user: { email: "mahmoud.ali@places-egy.com" } } })).id;
  assert.equal((await call("/leads", { method: "POST", cookie: mohsen, body: body(1, tlId) })).status, 400); // sales: his lead stays his
  assert.equal((await call("/leads", { method: "POST", cookie: ops, body: body(2, "not-an-employee") })).status, 400); // was a 500
  assert.equal(await prisma.lead.count({ where: { name: { startsWith: `E2E-H ${stamp}` } } }), 0);
});

test("lead codes come from the sequence: L-1001…, never shared even when created at the same moment", async () => {
  const mohsenId = (await prisma.employee.findFirstOrThrow({ where: { user: { email: "mohamed.mohsen@places-egy.com" } } })).id;
  const made = await Promise.all([1, 2, 3].map((i) => call("/leads", { method: "POST", cookie: ops, body: {
    name: `عميل كود ${i}`, phones: [`012${stamp.slice(-7)}${i}`], area: "التجمع الخامس", type: "Rent", channel: "Facebook", assignToId: mohsenId,
  } })));
  try {
    for (const r of made) assert.equal(r.status, 201, JSON.stringify(r.body));
    const codes = made.map((r) => r.body.code);
    assert.ok(codes.every((c) => /^L-\d{4,}$/.test(c) && Number(c.slice(2)) >= 1001), codes.join());
    assert.equal(new Set(codes).size, 3);
  } finally {
    await prisma.lead.deleteMany({ where: { id: { in: made.map((r) => r.body?.id).filter(Boolean) } } });
  }
});

test("a stage change goes on top of the Activity; the TL's doesn't stop his salesperson's SLA clock (Q4); the TL can comment on his team's lead", async () => {
  const id = await idOf(2); // the teammate's lead, untouched so far
  assert.equal((await call(`/leads/${id}`, { cookie: tl })).body.firstActionAt, null);
  assert.equal((await call(`/leads/${id}/stage`, { method: "PATCH", cookie: tl, body: { stage: "No Answer" } })).status, 200);
  const r = await call(`/leads/${id}`, { cookie: tl });
  assert.equal(r.body.firstActionAt, null); // only the holder's own action stops it
  assert.equal(r.body.activities[0].kind, "stage");
  assert.equal(r.body.noAnswerCount, 1);
  assert.equal((await call(`/leads/${id}/comments`, { method: "POST", cookie: tl, body: { text: "x".repeat(2000) } })).status, 201);
  assert.equal((await call(`/leads/${id}/comments`, { method: "POST", cookie: tl, body: { text: "x".repeat(2001) } })).status, 400);
});

/* ---------------- 1.4 Telesales: «يفضل عندي» or «التوزيع» ---------------- */

const AREA = `E2E منطقة ${stamp}`;
let hadeer: string;
const teleLeads: string[] = [];
before(async () => {
  hadeer = await session("hadertarek@places-egy.com");
  const mohsenId = (await prisma.employee.findFirstOrThrow({ where: { user: { email: "mohamed.mohsen@places-egy.com" } } })).id;
  // a test area covered by Mohsen only, so «التوزيع» has someone to go to. Only that area is touched, in one
  // statement: the routing tests (1.12) change other areas at the same time.
  await prisma.setting.upsert({ where: { key: "areaRouting" }, update: {}, create: { key: "areaRouting", value: {} } });
  await prisma.$executeRaw`UPDATE "system"."Setting" SET "value" = jsonb_set("value", ARRAY[${AREA}], ${JSON.stringify([mohsenId])}::jsonb) WHERE "key" = 'areaRouting'`;
});
cleanup(async () => {
  await prisma.lead.deleteMany({ where: { id: { in: teleLeads } } });
  await prisma.$executeRaw`UPDATE "system"."Setting" SET "value" = "value" - ${AREA} WHERE "key" = 'areaRouting'`;
  await prisma.$executeRaw`UPDATE "system"."Setting" SET "value" = jsonb_set("value", '{cursor}', ("value"->'cursor') - ARRAY[${AREA}, ${`${AREA}|rent`}, ${`${AREA}|sale`}]::text[]) WHERE "key" = 'routing' AND "value" ? 'cursor'`;
});

const teleLead = async (cookie: string, n: number, extra: object) => {
  const r = await call("/leads", { method: "POST", cookie, body: {
    name: `E2E-T ${stamp} ${n}`, phones: [`010${stamp.slice(-7)}${n}`], area: AREA, type: "Rent", channel: "Telesales", ...extra } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  teleLeads.push(r.body.id);
  return r.body.id as string;
};
const listCodes = async (cookie: string) =>
  (await call(`/leads?q=${encodeURIComponent(`E2E-T ${stamp}`)}&pageSize=100`, { cookie })).body.items.map((l: { name: string }) => l.name).sort();

test("Telesales «يفضل عندي»: stays with her, marked «مع Telesales», no SLA clock; the salesperson doesn't see it", async () => {
  const id = await teleLead(hadeer, 1, { keep: true });
  const r = await call(`/leads/${id}`, { cookie: hadeer });
  assert.equal(r.status, 200);
  assert.equal(r.body.assignedTo.name, "Hadeer Tarek");
  assert.equal(r.body.ownedByTelesales, true);
  assert.equal(r.body.activities.at(-1).text, "اتعمل بواسطة Hadeer Tarek · فضل عند Telesales");
  assert.deepEqual(await listCodes(hadeer), [`E2E-T ${stamp} 1`]);
  assert.equal((await call(`/leads/${id}`, { cookie: mohsen })).status, 404);
  // the SLA job reads the lead's own fields: with Telesales → leadSla() is null (domain test)
  const row = await prisma.lead.findUniqueOrThrow({ where: { id } });
  assert.equal(row.ownedByTelesales, true);
});

test("Telesales «التوزيع» (and the default): goes to the area's salesperson and leaves her list — 404 for her", async () => {
  const routed = await teleLead(hadeer, 2, { keep: false });
  const byDefault = await teleLead(hadeer, 3, {});
  for (const id of [routed, byDefault]) {
    const r = await call(`/leads/${id}`, { cookie: mohsen });
    assert.equal(r.status, 200, "the salesperson it went to sees it");
    assert.equal(r.body.ownedByTelesales, false);
    assert.equal(r.body.activities.at(-1).text, "اتعمل بواسطة Hadeer Tarek · اتوزع لـ Mohamed Mohsen");
    assert.equal((await call(`/leads/${id}`, { cookie: hadeer })).status, 404);
    assert.equal((await call(`/leads/${id}/comments`, { method: "POST", cookie: hadeer, body: { text: "x" } })).status, 404);
  }
  assert.deepEqual(await listCodes(hadeer), [`E2E-T ${stamp} 1`]); // only the one she kept
});

test("«keep» is Telesales' choice only: a salesperson's own lead stays his, not marked «مع Telesales»", async () => {
  const id = await teleLead(mohsen, 4, { keep: true });
  const r = await call(`/leads/${id}`, { cookie: mohsen });
  assert.equal(r.body.assignedTo.name, "Mohamed Mohsen");
  assert.equal(r.body.ownedByTelesales, false);
  assert.equal(r.body.activities.at(-1).text, "اتعمل بواسطة Mohamed Mohsen · فضل عنده (هو اللي دخّله)");
});

/* ---------------- 1.5 duplicates: every arrival counts, Operations decides (M-01 Q7, M-04 Q22) ---------------- */

const dupLeads: string[] = [];
cleanup(async () => {
  await prisma.lead.deleteMany({ where: { id: { in: dupLeads } } }); // arrivals and duplicates go with it (cascade)
  await prisma.notification.deleteMany({ where: { text: { contains: `E2E-D ${stamp}` } } });
});
const P1 = `011${stamp.slice(-7)}5`, P2 = `011${stamp.slice(-7)}6`;
let dupLeadId: string, dupCode: string, dupId: string;

test("a mobile we already have: no new lead, the arrival counts for its channel, the old lead says who tried, Operations is notified", async () => {
  const first = await call("/leads", { method: "POST", cookie: mohsen, body: {
    name: `E2E-D ${stamp} الأول`, phones: [P1], area: "التجمع الخامس", type: "Rent", channel: "Facebook", budget: "50000" } });
  assert.equal(first.status, 201, JSON.stringify(first.body));
  [dupLeadId, dupCode] = [first.body.id, first.body.code];
  dupLeads.push(dupLeadId);

  const again = await call("/leads", { method: "POST", cookie: hadeer, body: {
    name: `E2E-D ${stamp} التاني`, phones: [P2, P1], area: "التجمع الخامس", type: "Resale", space: 120, channel: "Google Ads", budget: "50000.00", keep: true } });
  assert.equal(again.status, 409);
  assert.equal(again.body.error, `العميل ده موجود (${dupCode}) · اتبعت للأوبريشن تقرر`);

  assert.equal(await prisma.lead.count({ where: { phones: { has: P1 } } }), 1); // no second lead
  const arrivals = await prisma.leadArrival.findMany({ where: { leadId: dupLeadId }, orderBy: { at: "asc" } });
  assert.deepEqual(arrivals.map((a) => [a.channel, a.duplicate]), [["Facebook", false], ["Google Ads", true]]);

  const d = await call(`/leads/${dupLeadId}`, { cookie: mohsen });
  assert.equal(d.body.activities[0].text, `Hadeer Tarek حاول يدخّل العميل ده تاني (${P2} / ${P1}) · مستني قرار الأوبريشن`);
  assert.equal(d.body.firstActionAt, null); // someone else's attempt isn't the salesperson's action

  const heba = await prisma.user.findUniqueOrThrow({ where: { email: "hebasalah@places-egy.com" } });
  assert.ok(await prisma.notification.findFirst({ where: { userId: heba.id, text: `عميل مكرر: E2E-D ${stamp} التاني موجود في ${dupCode} · قرّري أنهي بيانات تفضل` } }));
});

test("the queue is Operations' only: both sides side by side; sales and HR get 403", async () => {
  assert.equal((await call("/leads/duplicates", { cookie: mohsen })).status, 403);
  assert.equal((await call("/leads/duplicates", { cookie: hadeer })).status, 403);
  assert.equal((await call("/leads/duplicates", { cookie: hr })).status, 403);
  const r = await call("/leads/duplicates", { cookie: ops });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const row = r.body.find((x: { lead: { id: string } }) => x.lead.id === dupLeadId);
  assert.ok(row);
  dupId = row.id;
  assert.equal(row.by.name, "Hadeer Tarek");
  assert.equal(row.lead.code, dupCode);
  assert.equal(row.lead.assignedTo.name, "Mohamed Mohsen");
  assert.deepEqual([row.lead.name, row.lead.channel, row.lead.type, row.lead.budget], [`E2E-D ${stamp} الأول`, "Facebook", "Rent", "50000.00"]);
  assert.deepEqual([row.entry.name, row.entry.channel, row.entry.type, row.entry.space, row.entry.budget], [`E2E-D ${stamp} التاني`, "Google Ads", "Resale", 120, "50000.00"]);
  assert.equal((await call(`/leads/duplicates/${dupId}/decide`, { method: "POST", cookie: mohsen, body: {} })).status, 403);
});

test("Operations decides: chosen fields and the channel move, both mobiles stay, audited before/after; deciding twice is 409", async () => {
  const r = await call(`/leads/duplicates/${dupId}/decide`, { method: "POST", cookie: ops, body: { name: "new", channel: "new", budget: "new" } });
  assert.equal(r.status, 204, JSON.stringify(r.body));
  const lead = await prisma.lead.findUniqueOrThrow({ where: { id: dupLeadId } });
  assert.equal(lead.name, `E2E-D ${stamp} التاني`);
  assert.equal(lead.channel, "Google Ads");
  assert.equal(lead.type, "Rent"); // not chosen: the old one stays
  assert.equal(lead.budget?.toFixed(2), "50000.00"); // «50000» and «50000.00» are the same: nothing taken
  assert.deepEqual(lead.phones, [P1, P2]);

  const d = await call(`/leads/${dupLeadId}`, { cookie: mohsen });
  assert.equal(d.body.activities[0].text, "الأوبريشن قررت في التكرار: اتاخد من الجديد الاسم، الـ channel");
  const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityId: dupLeadId, action: "duplicate-decision" } });
  assert.deepEqual((audit.before as { name: string }).name, `E2E-D ${stamp} الأول`);
  assert.equal((audit.after as { channel: string }).channel, "Google Ads");

  assert.equal((await call(`/leads/duplicates/${dupId}/decide`, { method: "POST", cookie: ops, body: {} })).status, 409);
  assert.ok(!(await call("/leads/duplicates", { cookie: ops })).body.some((x: { id: string }) => x.id === dupId));
  assert.equal((await call("/leads/duplicates/nope/decide", { method: "POST", cookie: ops, body: {} })).status, 404);
  assert.equal((await call(`/leads/duplicates/${dupId}/decide`, { method: "POST", cookie: ops, body: { name: "maybe" } })).status, 400);
});

test("Q7: a mobile of the entry that became another lead meanwhile isn't added to the old one; the rest of the decision applies", async () => {
  const PA = `011${stamp.slice(-7)}7`, PB = `011${stamp.slice(-7)}8`;
  const base = { area: "التجمع الخامس", type: "Rent", channel: "Facebook" };
  const old = await call("/leads", { method: "POST", cookie: mohsen, body: { ...base, name: `E2E-D ${stamp} قديم`, phones: [PA] } });
  assert.equal(old.status, 201, JSON.stringify(old.body));
  dupLeads.push(old.body.id);
  assert.equal((await call("/leads", { method: "POST", cookie: hadeer, body: { ...base, name: `E2E-D ${stamp} مكرر`, phones: [PB, PA], keep: true } })).status, 409);
  // before Operations decides, PB comes in on its own and becomes a lead
  const other = await call("/leads", { method: "POST", cookie: mohsen, body: { ...base, name: `E2E-D ${stamp} لوحده`, phones: [PB] } });
  assert.equal(other.status, 201, JSON.stringify(other.body));
  dupLeads.push(other.body.id);

  const row = (await call("/leads/duplicates", { cookie: ops })).body.find((x: { lead: { id: string } }) => x.lead.id === old.body.id);
  assert.ok(row);
  const r = await call(`/leads/duplicates/${row.id}/decide`, { method: "POST", cookie: ops, body: { name: "new" } });
  assert.equal(r.status, 204, JSON.stringify(r.body));
  const lead = await prisma.lead.findUniqueOrThrow({ where: { id: old.body.id } });
  assert.deepEqual(lead.phones, [PA]); // PB stays on its own lead only
  assert.equal(lead.name, `E2E-D ${stamp} مكرر`); // the rest of the decision applies
  assert.equal(await prisma.lead.count({ where: { phones: { has: PB }, archivedAt: null } }), 1);
  const lines = (await prisma.leadActivity.findMany({ where: { leadId: old.body.id, kind: "duplicate" }, select: { text: true } })).map((a) => a.text);
  assert.ok(lines.includes(`رقم من الجديد موجود في ليد تاني (${other.body.code}) · مااتضافش`), lines.join("\n"));
  const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityId: old.body.id, action: "duplicate-decision" } });
  assert.deepEqual((audit.after as { notAdded?: string[] }).notAdded, [PB]);
});

/* ---------------- 1.6 the list's SLA column, the KPI tiles, the filters' choices ---------------- */

const slaCodes: string[] = [];
cleanup(async () => { await prisma.lead.deleteMany({ where: { code: { in: slaCodes } } }); });

test("list rows carry the SLA: a Fresh untouched lead assigned a month ago is pulled (100%); touched, with Telesales or unassigned → none", async () => {
  const mohsenId = (await prisma.employee.findFirstOrThrow({ where: { user: { email: "mohamed.mohsen@places-egy.com" } } })).id;
  const monthAgo = new Date(Date.now() - 30 * 24 * 3600e3);
  const mk = (n: number, extra: object) => {
    const c = `L-E2ES${stamp}${n}`; slaCodes.push(c);
    return { code: c, name: `E2E-S ${stamp} ${n}`, phones: [`0102${stamp.slice(-7)}${n}`], area: "التجمع الخامس", type: "Rent", channel: "Facebook",
      assignedToId: mohsenId, assignedAt: monthAgo, createdById: "e2e", ...extra };
  };
  await prisma.lead.createMany({ data: [mk(1, {}), mk(2, { touched: true }), mk(3, { ownedByTelesales: true }), mk(4, { assignedAt: null })] });
  const r = await call(`/leads?q=${encodeURIComponent(`E2E-S ${stamp}`)}&pageSize=10`, { cookie: ops });
  const sla = Object.fromEntries(r.body.items.map((l: { name: string; sla: unknown }) => [l.name.slice(-1), l.sla]));
  assert.deepEqual(sla["1"], { level: "pull", minutesLeft: 0, pct: 100 });
  assert.deepEqual([sla["2"], sla["3"], sla["4"]], [null, null, null]);
  assert.equal((await call(`/leads/${(await prisma.lead.findUniqueOrThrow({ where: { code: slaCodes[0]! } })).id}`, { cookie: mohsen })).body.sla.level, "pull");
});

test("summary: the tiles agree with the list for the same person; HR 403", async () => {
  for (const cookie of [mohsen, tl, ops]) {
    // the tiles are the «الليدز» tab's (clients); brokers have their own tab (1.28)
    const total = async (q: string) => (await call(`/leads?pageSize=1&kind=client${q}`, { cookie })).body.total;
    const read = async () => {
      const s = (await call("/leads/summary", { cookie })).body;
      const list = { total: await total(""), fresh: await total("&stage=Fresh"), qualified: await total("&qualified=true"), noAnswer: await total("&stage=No%20Answer"), interested: await total("&stage=Interested") };
      return { s, list, tiles: { total: s.total, fresh: s.fresh, qualified: s.qualified, noAnswer: s.noAnswer, interested: s.interested } };
    };
    // other test files create leads at the same time: compare a reading taken while nothing changed in between
    let r = await read();
    for (let i = 0; i < 20 && JSON.stringify(r.tiles) !== JSON.stringify(r.list); i++) { await new Promise((ok) => setTimeout(ok, 250)); r = await read(); } // a reading takes 6 calls, so wait for a quiet moment
    assert.deepEqual(r.tiles, r.list);
    assert.equal(typeof r.s.holidayMode, "boolean");
    assert.ok(r.s.slaRules.pullAfter > r.s.slaRules.warnAfter);
  }
  assert.equal((await call("/leads/summary", { cookie: hr })).status, 403);
});

test("filter choices: sales get no salespeople, a TL his team only, operations everyone; HR 403", async () => {
  const names = async (cookie: string) => (await call("/leads/options", { cookie })).body.salespeople.map((p: { name: string }) => p.name);
  assert.deepEqual(await names(mohsen), []);
  const team = await names(tl);
  assert.ok(team.includes("Mohamed Mohsen"));
  const otherTeamMember = (await prisma.employee.findFirstOrThrow({ where: { teamLeader: { user: { email: "mahmoud.ali@places-egy.com" } } } })).name;
  assert.ok(!team.includes(otherTeamMember));
  const all = await names(ops);
  assert.ok(all.includes("Mohamed Mohsen") && all.includes(otherTeamMember) && all.includes("Hadeer Tarek (Telesales)")); // demo: Telesales by name with «(Telesales)»
  assert.ok(!all.includes("HR Manager")); // HR doesn't hold leads
  assert.ok(Array.isArray((await call("/leads/options", { cookie: ops })).body.campaigns));
  assert.equal((await call("/leads/options", { cookie: hr })).status, 403);
});

test("board: every stage once, each lane's total is the list's count for that stage, at most 30 cards, same scope", async () => {
  for (const cookie of [mohsen, ops]) {
    const b = (await call("/leads/board", { cookie })).body;
    assert.equal(b.lanes.length, 10); // 14.5: the «Follow up …» stages are gone
    for (const lane of b.lanes) {
      // other test files add and move leads in parallel: compare the board and the list read back to back, retrying a moving lane
      let listTotal = -1;
      for (let i = 0; i < 4; i++) {
        listTotal = (await call(`/leads?pageSize=1&stage=${encodeURIComponent(lane.stage)}`, { cookie })).body.total;
        if (listTotal === lane.total) break;
        Object.assign(lane, (await call("/leads/board", { cookie })).body.lanes.find((l: { stage: string }) => l.stage === lane.stage));
      }
      assert.equal(lane.total, listTotal, lane.stage);
      assert.ok(lane.items.length <= 30 && lane.items.length === Math.min(30, lane.total), lane.stage);
      assert.ok(lane.items.every((l: { stage: string }) => l.stage === lane.stage));
    }
  }
  const filtered = (await call(`/leads/board?q=${encodeURIComponent(`E2E ${stamp}`)}`, { cookie: ops })).body;
  assert.equal(filtered.lanes.reduce((n: number, l: { total: number }) => n + l.total, 0), (await call(`/leads?pageSize=1&q=${encodeURIComponent(`E2E ${stamp}`)}`, { cookie: ops })).body.total);
  assert.equal((await call("/leads/board", { cookie: hr })).status, 403);
});

/* ---------------- 1.8 the new-lead form: mobiles checked while typed; the answer says who it went to ---------------- */

test("duplicate-check: the code for anyone who may create; the lead's id only for someone who may open it (M-01 Q7)", async () => {
  const mohsenId = (await prisma.employee.findFirstOrThrow({ where: { user: { email: "mohamed.mohsen@places-egy.com" } } })).id;
  const phone = `0128${stamp.slice(-7)}`;
  const made = await call("/leads", { method: "POST", cookie: ops, body: { name: `E2E-N ${stamp}`, phones: [phone], area: "التجمع الخامس", type: "Primary", channel: "Facebook", assignToId: mohsenId, note: "دور أرضي" } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.deepEqual([made.body.assignedTo.name, made.body.ownedByTelesales, typeof made.body.code], ["Mohamed Mohsen", false, "string"]);
  dupLeads.push(made.body.id);
  assert.equal((await prisma.lead.findUniqueOrThrow({ where: { id: made.body.id } })).note, "دور أرضي"); // the drawer's quote

  const check = async (cookie: string, q: string) => (await call(`/leads/duplicate-check?phones=${q}`, { cookie })).body;
  assert.deepEqual(await check(mohsen, `0100,${phone.slice(0, 4)}-${phone.slice(4)}`), { hit: { code: made.body.code, leadId: made.body.id } }); // his lead: link
  assert.deepEqual(await check(hadeer, phone), { hit: { code: made.body.code, leadId: null } }); // not hers: the code only
  assert.deepEqual(await check(mohsen, "01099999999"), { hit: null });
  assert.deepEqual(await check(mohsen, "abc"), { hit: null });
  assert.equal((await call(`/leads/duplicate-check?phones=${phone}`, { cookie: nancy })).status, 403); // can't create leads
});

/* ---------------- 1.10 the call log: «سجّل مكالمة», the first call vs arrival, the person's count ---------------- */

test("a call: on top of the Activity, stops the SLA clock, the first one is kept and measured against arrival (30 min)", async () => {
  const id = await idOf(1);
  const before = (await call("/leads/calls/mine", { cookie: mohsen })).body;
  assert.deepEqual(before.goal, { period: "week", target: 50 });
  const r = await call(`/leads/${id}/calls`, { method: "POST", cookie: mohsen });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual([r.body.activities[0].kind, r.body.activities[0].text, r.body.activities[0].by.name], ["call", "مكالمة اتسجّلت", "Mohamed Mohsen"]);
  assert.ok(r.body.firstActionAt);
  const first = r.body.firstCallAt;
  assert.ok(first);
  assert.equal(r.body.firstCallOnTime, true); // the seeded lead arrived moments ago
  const again = (await call(`/leads/${id}/calls`, { method: "POST", cookie: mohsen })).body;
  assert.equal(again.firstCallAt, first); // only the first one counts for the KPI
  assert.equal((await call("/leads/calls/mine", { cookie: mohsen })).body.count, before.count + 2);
  assert.equal(await prisma.auditLog.count({ where: { action: "call", after: { path: ["leadId"], equals: id } } }), 2);
});

test("a call needs leads: edit and the lead in scope; goals by role (Telesales 100 a day, operations none)", async () => {
  const id = await idOf(1);
  assert.equal((await call(`/leads/${id}/calls`, { method: "POST", cookie: nancy })).status, 403);
  assert.equal((await call(`/leads/${await idOf(3)}/calls`, { method: "POST", cookie: mohsen })).status, 404);
  assert.deepEqual((await call("/leads/calls/mine", { cookie: hadeer })).body.goal, { period: "day", target: 100 });
  assert.deepEqual((await call("/leads/calls/mine", { cookie: ops })).body, { goal: null, count: 0 });
  assert.equal((await call("/leads/calls/mine", { cookie: hr })).status, 403);
});

/* ---------------- 1.25 the Logs tab: the admin, and the roles the admin picks ---------------- */

let admin: string, savedLogRoles: unknown, logLeadId: string;
before(async () => {
  admin = await session("ahmed.eslam@places-egy.com");
  savedLogRoles = (await prisma.setting.findUnique({ where: { key: "leadLogRoles" } }))?.value;
});
cleanup(async () => {
  if (savedLogRoles === undefined) await prisma.setting.deleteMany({ where: { key: "leadLogRoles" } });
  else await prisma.setting.update({ where: { key: "leadLogRoles" }, data: { value: savedLogRoles as never } });
  if (logLeadId) await prisma.lead.deleteMany({ where: { id: logLeadId } });
});

test("Logs: only the admin by default — others don't get the tab and the endpoint refuses them", async () => {
  await call("/settings/leadLogRoles", { method: "PUT", cookie: admin, body: { value: [] } });
  const mohsenId = (await prisma.employee.findFirstOrThrow({ where: { user: { email: "mohamed.mohsen@places-egy.com" } } })).id;
  const made = await call("/leads", { method: "POST", cookie: admin, body: { name: `E2E-L ${stamp}`, phones: [`0127${stamp.slice(-7)}`], area: "التجمع الخامس", type: "Rent", channel: "Facebook", assignToId: mohsenId } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  logLeadId = made.body.id;
  await call(`/leads/${logLeadId}/comments`, { method: "POST", cookie: mohsen, body: { text: "كومنت للـ Logs" } });
  await call(`/leads/${logLeadId}/stage`, { method: "PATCH", cookie: mohsen, body: { stage: "Interested" } });

  assert.equal((await call(`/leads/${logLeadId}`, { cookie: mohsen })).body.canSeeLogs, false);
  assert.equal((await call(`/leads/${logLeadId}/logs`, { cookie: mohsen })).status, 403);
  assert.equal((await call(`/leads/${logLeadId}/logs`, { cookie: ops })).status, 403);

  assert.equal((await call(`/leads/${logLeadId}`, { cookie: admin })).body.canSeeLogs, true);
  const logs = (await call(`/leads/${logLeadId}/logs`, { cookie: admin })).body as { source: string; text: string; at: string }[];
  const sources = new Set(logs.map((x) => x.source));
  assert.deepEqual([...sources].sort(), ["audit", "auto", "comment"]);
  assert.ok(logs.some((x) => x.source === "comment" && x.text === "كومنت للـ Logs"));
  assert.ok(logs.some((x) => x.source === "audit" && x.text === "المرحلة اتغيرت من Fresh لـ Interested"));
  assert.ok(logs.some((x) => x.source === "audit" && x.text === "اتعمل الليد"));
  assert.ok(logs.some((x) => x.source === "auto" && x.text.startsWith("اتعمل بواسطة")));
  assert.deepEqual(logs.map((x) => x.at), [...logs.map((x) => x.at)].sort().reverse()); // newest first
});

test("Logs: the admin opens it to a role → that role sees it; still only inside its scope; only master:edit sets it", async () => {
  assert.equal((await call("/settings/leadLogRoles", { method: "PUT", cookie: ops, body: { value: ["ops"] } })).status, 403);
  assert.equal((await call("/settings/leadLogRoles", { method: "PUT", cookie: admin, body: { value: ["ops", "sales"] } })).status, 200);
  assert.equal((await call(`/leads/${logLeadId}`, { cookie: ops })).body.canSeeLogs, true);
  assert.equal((await call(`/leads/${logLeadId}/logs`, { cookie: ops })).status, 200);
  assert.equal((await call(`/leads/${logLeadId}/logs`, { cookie: mohsen })).status, 200); // his lead
  assert.equal((await call(`/leads/${await idOf(3)}/logs`, { cookie: mohsen })).status, 404); // another team's: out of scope
  const tlOnly = await session("mahmoud.ali@places-egy.com"); // a Team Leader: «tl» wasn't picked
  assert.equal((await call(`/leads/${logLeadId}/logs`, { cookie: tlOnly })).status, 403);
  // client 14/12: Abdallah is a Team Leader only now (migration abdallah_sleem_team_leader_only), like the other three
  assert.equal((await call(`/leads/${logLeadId}`, { cookie: tl })).body.canSeeLogs, false);
});

test("Logs: «مين يشوف الـ Logs» from the lead's Logs tab — whoever manages access sets it, audited under access; the tab's count", async () => {
  // the demo's card is for access:edit — sales and operations can't, the admin can
  assert.equal((await call("/leads/log-roles", { method: "PUT", cookie: mohsen, body: { roles: ["sales"] } })).status, 403);
  assert.equal((await call("/leads/log-roles", { method: "PUT", cookie: ops, body: { roles: ["ops"] } })).status, 403);
  assert.equal((await call("/leads/log-roles", { method: "PUT", cookie: admin, body: { roles: "ops" } })).status, 400);
  const since = new Date();
  const r = await call("/leads/log-roles", { method: "PUT", cookie: admin, body: { roles: ["ops", "ops", "telesales"] } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.roles, ["ops", "telesales"]); // twice is kept once
  const audit = await prisma.auditLog.findFirstOrThrow({ where: { entity: "Setting", entityId: "leadLogRoles", at: { gte: since } }, orderBy: { at: "desc" } });
  assert.equal(audit.module, "access");
  assert.equal((await call(`/leads/${logLeadId}`, { cookie: mohsen })).body.canSeeLogs, false); // sales was taken off
  assert.equal((await call(`/leads/${logLeadId}`, { cookie: mohsen })).body.logCount, null);
  // the tab's count is the number of lines the tab lists
  const detail = (await call(`/leads/${logLeadId}`, { cookie: ops })).body;
  const lines = (await call(`/leads/${logLeadId}/logs`, { cookie: ops })).body as unknown[];
  assert.equal(detail.logCount, lines.length);
  assert.ok(lines.length >= 5);
});

/* ---------------- 1.28 Client / Broker: two tabs, the same filters in both ---------------- */

const kindLeads: string[] = [];
cleanup(async () => { await prisma.lead.deleteMany({ where: { id: { in: kindLeads } } }); });

test("a broker isn't in «الليدز»; the filters apply to both tabs and their counts; selfEntered marks a salesperson's own lead", async () => {
  const mohsenId = (await prisma.employee.findFirstOrThrow({ where: { user: { email: "mohamed.mohsen@places-egy.com" } } })).id;
  const mk = async (cookie: string, n: number, extra: object) => {
    const r = await call("/leads", { method: "POST", cookie, body: { name: `E2E-K ${stamp} ${n}`, phones: [`0129${stamp.slice(-6)}${n}`], area: "التجمع الخامس", type: "Rent", channel: "Facebook", ...extra } });
    assert.equal(r.status, 201, JSON.stringify(r.body)); kindLeads.push(r.body.id); return r.body.id as string;
  };
  const broker = await mk(ops, 1, { kind: "broker", assignToId: mohsenId });
  const client = await mk(ops, 2, { assignToId: mohsenId }); // no kind: a client
  const own = await mk(mohsen, 3, {});

  const names = async (cookie: string, q: string) => (await call(`/leads?q=${encodeURIComponent(`E2E-K ${stamp}`)}&pageSize=50${q}`, { cookie })).body.items.map((l: { id: string; kind: string }) => [l.id, l.kind]);
  assert.deepEqual((await names(ops, "&kind=client")).map((x: string[]) => x[0]).sort(), [client, own].sort());
  assert.deepEqual(await names(ops, "&kind=broker"), [[broker, "broker"]]);

  const tabs = async (cookie: string, q: string) => (await call(`/leads/tabs?q=${encodeURIComponent(`E2E-K ${stamp}`)}${q}`, { cookie })).body;
  assert.deepEqual(await tabs(ops, ""), { client: 2, broker: 1, safwat: 0, doneDeal: 0 });
  assert.deepEqual(await tabs(ops, `&assignedToId=${mohsenId}&kind=broker`), { client: 2, broker: 1, safwat: 0, doneDeal: 0 }); // the tab itself doesn't narrow the counts
  const eidId = (await prisma.employee.findFirstOrThrow({ where: { user: { email: "mohamed.eid@places-egy.com" } } })).id;
  assert.deepEqual(await tabs(ops, `&assignedToId=${eidId}`), { client: 0, broker: 0, safwat: 0, doneDeal: 0 }); // the salesperson filter applies to both
  assert.deepEqual(await tabs(mohsen, ""), { client: 2, broker: 1, safwat: 0, doneDeal: 0 }); // all three are his
  assert.equal((await call("/leads/tabs", { cookie: hr })).status, 403);

  const board = (await call(`/leads/board?q=${encodeURIComponent(`E2E-K ${stamp}`)}&kind=broker`, { cookie: ops })).body;
  assert.equal(board.lanes.reduce((n: number, l: { total: number }) => n + l.total, 0), 1);
  const sumBroker = (await call("/leads/summary?kind=broker", { cookie: ops })).body.total;
  assert.ok(sumBroker >= 1);

  const flags = await prisma.lead.findMany({ where: { id: { in: kindLeads } }, select: { id: true, selfEntered: true } });
  assert.deepEqual(Object.fromEntries(flags.map((f) => [f.id, f.selfEntered])), { [broker]: false, [client]: false, [own]: true });
  assert.equal((await call("/leads", { method: "POST", cookie: ops, body: { name: "x x", phones: ["01099990001"], area: "x", type: "Rent", channel: "Facebook", kind: "agent" } })).status, 400);
});

/* ---------------- 1.11 the gaps: scope on writes, duplicates written differently, Qualified through the API ---------------- */

const gapCode = (n: number) => `L-E2EG${stamp}${n}`;
const gapPhone = (n: number) => `0154${stamp.slice(-6)}${n}`; // not 010x/011x: `010${stamp.slice(-7)}` and P1 build the same number when that digit matches
cleanup(async () => {
  await prisma.lead.deleteMany({ where: { code: { startsWith: `L-E2EG${stamp}` } } }); // activities, arrivals, duplicates cascade
  await prisma.notification.deleteMany({ where: { text: { contains: `E2E-G ${stamp}` } } });
});
const ownerEmail = async (leaderEmail: string) => (await prisma.user.findFirstOrThrow({
  where: { email: { not: "mohamed.mohsen@places-egy.com" }, employee: { teamLeader: { user: { email: leaderEmail } } } } })).email;
const gapLead = async (n: number, email: string, extra: object = {}) => {
  const owner = (await prisma.employee.findFirstOrThrow({ where: { user: { email } } })).id;
  return (await prisma.lead.create({ data: { code: gapCode(n), name: `E2E-G ${stamp} ${n}`, phones: [gapPhone(n)], area: "التجمع الخامس",
    type: "Rent", channel: "Facebook", assignedToId: owner, assignedAt: new Date(), createdById: "e2e", ...extra } })).id;
};
// Cancellation needs a reason from the client's list (22 Nov)
const stageTo = (id: string, cookie: string, stage: string) => call(`/leads/${id}/stage`, { method: "PATCH", cookie, body: { stage, ...(stage === "Cancellation" ? { reason: "Rent Outside" } : {}) } });

test("Qualified through the API (M-01 2.7, Q8): Cancellation / Hold before Interested don't qualify; once Interested it never goes back", async () => {
  const id = await gapLead(1, "mohamed.mohsen@places-egy.com");
  const mohsenId = (await prisma.employee.findFirstOrThrow({ where: { user: { email: "mohamed.mohsen@places-egy.com" } } })).id;
  const qualified = async () => (await call(`/leads/${id}`, { cookie: ops })).body.qualified as boolean;
  // Not Interested / Cancellation go to the Draft Admin (1.27): Operations sends the lead back to him, as Fresh
  const backFromDraftAdmin = async () => {
    const stay = await prisma.leadDraft.findFirstOrThrow({ where: { leadId: id, kind: "admin", decidedAt: null } });
    assert.equal((await call(`/leads/drafts/${stay.id}/decide`, { method: "POST", cookie: ops, body: { to: mohsenId } })).status, 201);
  };
  assert.equal((await stageTo(id, mohsen, "Cancellation")).status, 200);
  assert.equal(await qualified(), false); // Q8: Cancellation counts only after Interested
  await backFromDraftAdmin();
  assert.equal((await stageTo(id, mohsen, "Hold")).status, 200);
  assert.equal(await qualified(), false);
  assert.equal((await stageTo(id, mohsen, "Interested")).status, 200);
  assert.equal(await qualified(), true);
  for (const back of ["Not Interested", "No Answer", "Cancellation", "Fresh"]) {
    assert.equal((await stageTo(id, mohsen, back)).status, 200);
    assert.equal(await qualified(), true, `still Qualified after ${back}`);
    if (back === "Not Interested" || back === "Cancellation") await backFromDraftAdmin();
  }
  // the list's Qualified filter follows the stored flag, not the current stage
  const listed = (await call(`/leads?q=${gapCode(1)}&qualified=true`, { cookie: mohsen })).body;
  assert.deepEqual([listed.total, listed.items[0]?.stage], [1, "Fresh"]);
  // every move is audited with before / after
  const audits = await prisma.auditLog.findMany({ where: { entityId: id, action: "stage" }, orderBy: { id: "asc" } });
  assert.equal(audits.length, 7);
  assert.deepEqual([audits[2]!.before, audits[2]!.after], [{ stage: "HOLD" }, { stage: "INTERESTED" }]);
});

test("scope on writes: outside it a stage change, a comment or a call is 404 and changes nothing; view-only is 403", async () => {
  const otherTeam = await gapLead(2, await ownerEmail("mahmoud.ali@places-egy.com"));
  const teammate = await gapLead(3, await ownerEmail("abdallah.sleem@places-egy.com"));
  for (const [cookie, id] of [[mohsen, otherTeam], [mohsen, teammate], [tl, otherTeam], [hadeer, otherTeam]] as const) {
    assert.equal((await stageTo(id, cookie, "Interested")).status, 404);
    assert.equal((await call(`/leads/${id}/comments`, { method: "POST", cookie, body: { text: "x" } })).status, 404);
    assert.equal((await call(`/leads/${id}/calls`, { method: "POST", cookie })).status, 404);
  }
  const untouched = await prisma.lead.findUniqueOrThrow({ where: { id: otherTeam }, include: { _count: { select: { activities: true } } } });
  assert.deepEqual([untouched.stage, untouched.qualified, untouched.touched, untouched._count.activities], ["FRESH", false, false, 0]);
  assert.equal(await prisma.auditLog.count({ where: { entityId: otherTeam } }), 0);

  assert.equal((await stageTo(teammate, tl, "No Answer")).status, 200); // the TL acts on his team's lead
  assert.equal((await stageTo(otherTeam, ops, "Interested")).status, 200); // operations: all
  assert.equal((await stageTo(teammate, nancy, "Interested")).status, 403); // leads: view only
  assert.equal((await stageTo(teammate, hr, "Interested")).status, 403);
  assert.equal((await stageTo(teammate, ops, "Somewhere")).status, 400);
});

test("a duplicate is found however the mobile is written, in any of the lead's mobiles; the same mobile twice in one form is kept once", async () => {
  const id = await gapLead(4, "mohamed.mohsen@places-egy.com", { phones: [gapPhone(4), gapPhone(5)] });
  const spaced = `${gapPhone(5).slice(0, 4)} ${gapPhone(5).slice(4, 7)}-${gapPhone(5).slice(7)}`;
  const r = await call("/leads", { method: "POST", cookie: tl, body: { name: `E2E-G ${stamp} تاني`, phones: [spaced], area: "التجمع الخامس", type: "Rent", channel: "Instagram" } });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.error, `العميل ده موجود (${gapCode(4)}) · اتبعت للأوبريشن تقرر`);
  assert.equal(await prisma.lead.count({ where: { OR: [{ phones: { has: gapPhone(4) } }, { phones: { has: gapPhone(5) } }] } }), 1);
  assert.deepEqual((await prisma.leadArrival.findMany({ where: { leadId: id } })).map((a) => [a.channel, a.duplicate]), [["Instagram", true]]);

  const dashed = `${gapPhone(6).slice(0, 3)}-${gapPhone(6).slice(3)}`;
  const twice = await call("/leads", { method: "POST", cookie: mohsen, body: { name: `E2E-G ${stamp} مرتين`, phones: [gapPhone(6), dashed], area: "التجمع الخامس", type: "Rent", channel: "Facebook" } });
  assert.equal(twice.status, 201, JSON.stringify(twice.body));
  await prisma.lead.update({ where: { id: twice.body.id }, data: { code: gapCode(6) } }); // so the cleanup finds it
  assert.deepEqual((await prisma.lead.findUniqueOrThrow({ where: { id: twice.body.id } })).phones, [gapPhone(6)]);
  // client 17/12: any number goes as typed (a short one too); an empty one is still refused
  assert.equal((await call("/leads", { method: "POST", cookie: mohsen, body: { name: `E2E-G ${stamp} غلط`, phones: ["   "], area: "x", type: "Rent", channel: "Facebook" } })).status, 400);
});

test("«مكالمات التحقق (Second Calls)» is gone (client 2/12): no list, no «Second Call Done», even for Operations", async () => {
  assert.equal((await call("/leads/second-calls", { cookie: ops })).status, 404);
  const lead = await prisma.lead.findFirstOrThrow({ select: { id: true } });
  assert.equal((await call(`/leads/second-calls/${lead.id}`, { method: "POST", cookie: ops, body: { called: true, sent: true, note: "x" } })).status, 404);
});
