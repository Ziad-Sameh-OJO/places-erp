/**
 * 1.20 «شيت الشركات» (M-01 2.1, 6.1): Telesales (Hadeer) keeps the sheet by category and adds Outbound companies; a
 * company someone else writes on a lead that isn't in the sheet reaches Telesales, who adds it with its category.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { call, session } from "./helpers.ts";

const START = new Date();
const stamp = String(Date.now());
const NAME = `E2E-C ${stamp}`;
let hadeer: string, heba: string, mohsen: string, hr: string, hadeerUser: string, category: string;
const leadIds: string[] = [];

before(async () => {
  [hadeer, heba, mohsen, hr] = await Promise.all(["hadertarek@places-egy.com", "hebasalah@places-egy.com", "mohamed.mohsen@places-egy.com", "hr.manager@places-egy.com"].map((e) => session(e)));
  hadeerUser = (await prisma.user.findUniqueOrThrow({ where: { email: "hadertarek@places-egy.com" } })).id;
  const cats = (await call("/companies?pageSize=1", { cookie: hadeer })).body.categories as { name: string }[];
  category = cats.at(-1)!.name; // the report test (1.21) adds to the first ones at the same time
});
after(async () => {
  await prisma.lead.deleteMany({ where: { id: { in: leadIds } } }); // their company requests go with them
  const companies = await prisma.company.findMany({ where: { name: { startsWith: NAME } }, select: { id: true } });
  await prisma.auditLog.deleteMany({ where: { entityId: { in: companies.map((c) => c.id) } } });
  await prisma.company.deleteMany({ where: { id: { in: companies.map((c) => c.id) } } });
  await prisma.notification.deleteMany({ where: { createdAt: { gte: START }, text: { contains: NAME } } });
  await prisma.$disconnect();
});

const newLeadRaw = (cookie: string, n: number, extra: object) =>
  call("/leads", { method: "POST", cookie, body: { name: `${NAME} عميل ${n}`, phones: [`0108${stamp.slice(-6)}${n}`], area: "التجمع الخامس", type: "Rent", channel: "Facebook", ...extra } });
const newLead = async (cookie: string, n: number, extra: object) => {
  const r = await newLeadRaw(cookie, n, extra);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  leadIds.push(r.body.id);
  return r.body as { id: string; code: string };
};

test("who: the sheet for Telesales and Operations; adding is Telesales' only (403 for Operations); sales and HR 403", async () => {
  assert.equal((await call("/companies", { cookie: hadeer })).status, 200);
  assert.equal((await call("/companies", { cookie: heba })).status, 200);
  assert.equal((await call("/companies", { cookie: mohsen })).status, 403);
  assert.equal((await call("/companies", { cookie: hr })).status, 403);
  assert.equal((await call("/companies", { method: "POST", cookie: heba, body: { name: `${NAME} x`, category, number: "0100" } })).status, 403);
});

test("Outbound: added under its category, counted this week, audited; same name (any case) or number is 409; a lead's number is said", async () => {
  const before = (await call("/companies?pageSize=1", { cookie: hadeer })).body;
  const lead = await newLead(heba, 1, {});
  const phone = `0108${stamp.slice(-6)}1`;
  const r = await call("/companies", { method: "POST", cookie: hadeer, body: { name: `${NAME} أولى`, category, number: phone } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual([r.body.category, r.body.leadCode], [category, lead.code]);
  const after = (await call(`/companies?pageSize=5&category=${encodeURIComponent(category)}`, { cookie: hadeer })).body;
  // counts across the whole sheet: another test file may add a company at the same moment, so at least ours
  assert.ok(after.outboundThisWeek >= before.outboundThisWeek + 1);
  assert.ok(after.categories.find((c: { name: string }) => c.name === category).count >= before.categories.find((c: { name: string }) => c.name === category).count + 1);
  assert.ok(after.items.some((c: { name: string; outbound: boolean }) => c.name === `${NAME} أولى` && c.outbound));
  assert.ok(await prisma.auditLog.findFirst({ where: { entity: "Company", entityId: r.body.id, action: "create" } }));
  assert.equal((await call("/companies", { method: "POST", cookie: hadeer, body: { name: `  ${NAME} أولى `.toUpperCase(), category, number: "01111111111" } })).status, 409);
  assert.equal((await call("/companies", { method: "POST", cookie: hadeer, body: { name: `${NAME} تانية`, category, number: phone } })).status, 409);
  assert.equal((await call("/companies", { method: "POST", cookie: hadeer, body: { name: `${NAME} تالتة`, category: "مش موجودة", number: "0122" } })).status, 400);
  assert.equal((await call("/companies", { method: "POST", cookie: hadeer, body: { name: `${NAME} رابعة`, category } })).status, 400); // the number is required
});

test("client 14/12: a new company on anyone's lead goes straight into the sheet («others» until Telesales sets it), with the lead's contact", async () => {
  const lead = await newLead(mohsen, 2, { company: `${NAME} جديدة` });
  const sheet = (await prisma.lead.findUniqueOrThrow({ where: { id: lead.id }, include: { company: true } })).company;
  assert.deepEqual([sheet?.name, sheet?.category], [`${NAME} جديدة`, "others"]);
  // the lead's contact goes into the sheet with it, not the name and category only (client 10/12)
  assert.deepEqual([sheet?.contactName, sheet?.number], [`${NAME} عميل 2`, `0108${stamp.slice(-6)}2`]);
  // nothing waits for Telesales, nobody is asked to add it
  assert.equal(await prisma.companyRequest.count({ where: { leadId: lead.id } }), 0);
  assert.equal(await prisma.notification.count({ where: { text: { contains: `«${NAME} جديدة»` } } }), 0);
  assert.ok(await prisma.auditLog.findFirst({ where: { entity: "Company", entityId: sheet!.id, action: "create" } }));
});

test("the category picked on the lead goes into the sheet with it (a category off the list is 400)", async () => {
  assert.equal((await newLeadRaw(mohsen, 9, { company: `${NAME} مقترحة غلط`, companyCategory: "مش موجودة" })).status, 400);
  const lead = await newLead(mohsen, 8, { company: `${NAME} مقترحة`, companyCategory: category });
  const c = (await prisma.lead.findUniqueOrThrow({ where: { id: lead.id }, include: { company: true } })).company;
  assert.deepEqual([c?.name, c?.category], [`${NAME} مقترحة`, category]);
});

test("Telesales' own lead with a new company: «أضيفها لشيت الشركات» adds it at once, nobody is notified", async () => {
  const lead = await newLead(hadeer, 3, { company: `${NAME} من هدير`, companyCategory: category, keep: true });
  const row = await prisma.lead.findUniqueOrThrow({ where: { id: lead.id }, include: { company: true } });
  assert.deepEqual([row.company?.name, row.company?.category], [`${NAME} من هدير`, category]);
  assert.equal(await prisma.notification.count({ where: { text: { contains: `${NAME} من هدير` } } }), 0);
  // a company already in the sheet, in another case: the lead points to it, no request
  const again = await newLead(mohsen, 4, { company: `${NAME} من هدير`.toUpperCase() });
  assert.equal((await prisma.lead.findUniqueOrThrow({ where: { id: again.id } })).companyId, row.companyId);
  assert.equal(await prisma.companyRequest.count({ where: { leadId: again.id } }), 0);
});

test("«عدّل»: Telesales edits every column; a name or number another company has is 409; others 403; audited", async () => {
  const add = (n: string, num: string) => call("/companies", { method: "POST", cookie: hadeer, body: { name: `${NAME} ${n}`, category, number: num } });
  const a = (await add("edit-a", `0155${stamp.slice(-7)}`)).body.id as string;
  await add("edit-b", `0166${stamp.slice(-7)}`);
  const body = {
    name: `${NAME} edit-a2`, category, number: `0155${stamp.slice(-7)}`, contactName: "أحمد", contactTitle: "HR", email: "a@x.com",
    currentLocation: "التجمع", currentSpace: 300, contractStart: "2026-01-01", contractEnd: "2027-01-01", averageRent: "650.50", annualEscalation: 10, feedback: "مهتمين",
  };
  const r = await call(`/companies/${a}`, { method: "PATCH", cookie: hadeer, body });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.name, r.body.currentSpace, r.body.contractEnd, r.body.averageRent, r.body.feedback], [`${NAME} edit-a2`, 300, "2027-01-01", "650.50", "مهتمين"]);
  // clearing a column: null
  assert.equal((await call(`/companies/${a}`, { method: "PATCH", cookie: hadeer, body: { ...body, feedback: null, email: null } })).body.feedback, null);
  assert.equal((await call(`/companies/${a}`, { method: "PATCH", cookie: hadeer, body: { ...body, name: `${NAME} edit-b` } })).status, 409);
  assert.equal((await call(`/companies/${a}`, { method: "PATCH", cookie: hadeer, body: { ...body, contractEnd: "2025-01-01" } })).status, 400); // ends before it starts
  assert.equal((await call(`/companies/${a}`, { method: "PATCH", cookie: heba, body })).status, 403); // Operations reads, Telesales keeps
  assert.equal((await call(`/companies/${a}`, { method: "PATCH", cookie: mohsen, body })).status, 403);
  assert.equal(await prisma.auditLog.count({ where: { entity: "Company", entityId: a, action: "update" } }), 2);
});

test("«عدّل» a company whose category was switched off: its feedback is saved; moving it to an inactive category is 400", async () => {
  const off = `E2E قديمة ${stamp}`; // a category no longer in the active list
  const c = await prisma.company.create({ data: { name: `${NAME} off-cat`, category: off, number: `0177${stamp.slice(-7)}`, createdById: hadeerUser } });
  const body = { name: c.name, category: off, number: c.number, feedback: "لسه بيدوروا" };
  assert.equal((await call(`/companies/${c.id}`, { method: "PATCH", cookie: heba, body })).status, 403);
  const r = await call(`/companies/${c.id}`, { method: "PATCH", cookie: hadeer, body });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.category, r.body.feedback], [off, "لسه بيدوروا"]);
  const moved = await call(`/companies/${c.id}`, { method: "PATCH", cookie: hadeer, body: { ...body, category: "مش موجودة" } });
  assert.equal(moved.status, 400);
  assert.equal(moved.body.error, "الكاتيجوري دي مش في القايمة");
  assert.equal((await call(`/companies/${c.id}`, { method: "PATCH", cookie: hadeer, body: { ...body, category } })).body.category, category);
});

test("every lead that writes the same new company points to the one row in the sheet", async () => {
  const one = await newLead(mohsen, 5, { company: `${NAME} مكررة` });
  const two = await newLead(mohsen, 6, { company: `${NAME} مكررة` });
  const leads = await prisma.lead.findMany({ where: { id: { in: [one.id, two.id] } }, select: { companyId: true } });
  assert.ok(leads[0]!.companyId && leads[0]!.companyId === leads[1]!.companyId);
  assert.equal(await prisma.company.count({ where: { name: `${NAME} مكررة` } }), 1);
});

test("a lead whose company changed before Telesales added the old one keeps its new company; the old request is gone", async () => {
  const lead = await newLead(mohsen, 7, { company: `${NAME} قديمة` });
  const r = await call(`/leads/${lead.id}`, { method: "PUT", cookie: mohsen, body: {
    name: `${NAME} عميل 7`, kind: "client", company: `${NAME} أولى`, phones: [`0108${stamp.slice(-6)}7`], area: "التجمع الخامس", type: "Rent",
  } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const inSheet = (await prisma.lead.findUniqueOrThrow({ where: { id: lead.id }, include: { company: true } })).company?.name;
  assert.equal(inSheet, `${NAME} أولى`); // added by the Outbound test above
  assert.equal(await prisma.companyRequest.count({ where: { leadId: lead.id, status: "pending" } }), 0);
  assert.ok(!((await call("/companies/pending", { cookie: hadeer })).body as { lead: { id: string } }[]).some((x) => x.lead.id === lead.id));
});

test("«عدّل» the sheet's «date» (the last contact): Telesales writes it; empty falls back to when it was added", async () => {
  const c = await prisma.company.create({ data: { name: `${NAME} date`, category, number: `0188${stamp.slice(-7)}`, createdById: hadeerUser } });
  const body = { name: c.name, category, number: c.number, contactedOn: "2026-10-01" };
  assert.equal((await call(`/companies/${c.id}`, { method: "PATCH", cookie: hadeer, body })).body.date, "2026-10-01");
  assert.equal((await call(`/companies/${c.id}`, { method: "PATCH", cookie: hadeer, body: { ...body, contactedOn: null } })).body.date, c.createdAt.toISOString().slice(0, 10));
});

test("Nancy 14/12: a request Hadeer approves lands in the sheet with the lead's data — the person, the mobile, the email", async () => {
  const lead = await newLead(heba, 0, { email: `c${stamp}@example.com` });
  const req = await prisma.companyRequest.create({ data: { name: `${NAME} بموافقة`, leadId: lead.id, byUserId: hadeerUser, category } });
  const r = await call(`/companies/pending/${req.id}`, { method: "POST", cookie: hadeer, body: { category } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const c = await prisma.company.findUniqueOrThrow({ where: { id: r.body.id } });
  assert.deepEqual([c.name, c.category, c.contactName, c.number, c.email], [`${NAME} بموافقة`, category, `${NAME} عميل 0`, `0108${stamp.slice(-6)}0`, `c${stamp}@example.com`]);
  assert.equal((await prisma.lead.findUniqueOrThrow({ where: { id: lead.id } })).companyId, c.id);
});

test("client 15/12: the old leads' companies still waiting for Telesales go into the sheet; one already there is linked; a lead that changed keeps its own", async () => {
  const phone = (d: number) => [`0109${stamp.slice(-6)}${d}`]; // 0108…0-9 are the other tests'
  const [a, b, c] = [await newLead(heba, 10, { phones: phone(0) }), await newLead(heba, 11, { phones: phone(1) }), await newLead(heba, 12, { phones: phone(2), company: `${NAME} أولى` })];
  const old = new Date(Date.now() - 30 * 864e5);
  const req = (leadId: string, name: string, cat: string | null) => prisma.companyRequest.create({ data: { name, leadId, byUserId: hadeerUser, category: cat, createdAt: old } });
  const r1 = await req(a.id, `${NAME} ليد قديم`, "مش موجودة"); // a category no longer on the list: «others»
  const r2 = await req(b.id, `${NAME} ليد قديم`.replace("قديم", "قديم "), category); // the same company again
  const r3 = await req(c.id, `${NAME} اتغيرت`, category); // its lead has a company now
  // Telesales opens the sheet's list: nothing is left waiting
  const list = (await call("/companies/pending", { cookie: hadeer })).body as { id: string }[];
  assert.ok(!list.some((x) => [r1.id, r2.id, r3.id].includes(x.id)));
  const leads = await prisma.lead.findMany({ where: { id: { in: [a.id, b.id, c.id] } }, include: { company: true } });
  const by = (id: string) => leads.find((l) => l.id === id)!;
  assert.deepEqual([by(a.id).company?.name, by(a.id).company?.category, by(a.id).company?.contactName], [`${NAME} ليد قديم`, "others", `${NAME} عميل 10`]);
  assert.equal(by(b.id).companyId, by(a.id).companyId);
  assert.equal(by(c.id).company?.name, `${NAME} أولى`);
  assert.deepEqual((await prisma.companyRequest.findMany({ where: { id: { in: [r1.id, r2.id, r3.id] } } })).map((r) => r.status), ["added", "added", "added"]);
  assert.equal(await prisma.company.count({ where: { name: `${NAME} ليد قديم` } }), 1);
  assert.ok(await prisma.auditLog.findFirst({ where: { entity: "Company", entityId: by(a.id).companyId!, action: "create", userId: hadeerUser } }));
});

test("Nancy 16/12: the Office Manager adds a company with every column at once, opens it and edits it; not counted as Telesales' Outbound", async (t) => {
  // the seed gives the Office Manager «leads: view»; on the live system her role holds «leads: import» (she opens the sheet)
  const nancyId = (await prisma.user.findUniqueOrThrow({ where: { email: "nancy.eslam@places-egy.com" }, select: { id: true } })).id;
  await prisma.permissionOverride.upsert({ where: { userId_module: { userId: nancyId, module: "leads" } }, create: { userId: nancyId, module: "leads", actions: ["view", "import"] }, update: { actions: ["view", "import"] } });
  t.after(() => prisma.permissionOverride.deleteMany({ where: { userId: nancyId, module: "leads" } }));
  const nancy = await session("nancy.eslam@places-egy.com");
  const r = await call("/companies", { method: "POST", cookie: nancy, body: {
    name: `${NAME} مكتب نانسي`, category, number: `0122${stamp.slice(-7)}`, contactName: "أستاذ كريم", contactTitle: "HR Manager", email: "karim@example.com",
    currentLocation: "المعادي", currentSpace: 250, contractEnd: "2027-06-30", averageRent: "180000", feedback: "مهتمين بنقل المقر",
  } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const saved = await prisma.company.findUniqueOrThrow({ where: { id: r.body.id } });
  assert.equal(saved.contactName, "أستاذ كريم");
  assert.equal(saved.currentSpace, 250);
  assert.equal(saved.contractEnd?.toISOString().slice(0, 10), "2027-06-30");
  assert.equal(saved.outbound, false);
  const edit = await call(`/companies/${saved.id}`, { method: "PATCH", cookie: nancy, body: { name: saved.name, category, number: saved.number, contactName: "أستاذة منى", feedback: null } });
  assert.equal(edit.status, 200, JSON.stringify(edit.body));
  assert.equal(edit.body.contactName, "أستاذة منى");
  assert.equal(edit.body.feedback, null);
  assert.equal(edit.body.email, null); // left empty in the form = cleared, as for Telesales
  assert.equal(await prisma.auditLog.count({ where: { entityId: saved.id, action: { in: ["create", "update"] } } }), 2);
});
