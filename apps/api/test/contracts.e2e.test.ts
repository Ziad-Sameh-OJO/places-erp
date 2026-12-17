/**
 * 6.1 the contract of a Done Deal and its installment table (M-11 2.1 · 3.2 · 4.1), asked for as a «طلب عقد» (client
 * 29/11): Mohamed Mohsen (sales) asks for the contract of his approved deal; Heba Salah (Operations) gets it, uploads
 * the written PDF and it becomes active with the generated table; Ahmed Ashraf (Finance) sees every contract; Omar
 * Gamal (sales, another team) sees none of Mohsen's; Nancy (Office Manager) views and fixes data but doesn't ask;
 * Basant (HR) and Manar (Inventory) nothing.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { addMonths, localDate } from "@places/domain";
import { contractRenewalTick } from "../../worker/src/processors/contract-renewal.ts";
import { contractExpiryTick } from "../../worker/src/processors/contract-expiry.ts";
import { calendarLock, call, mark, session, workingNow } from "./helpers.ts";

const stamp = String(Date.now());
const C = `E2E ${stamp} عقد`;
mark(C); // a value change is mailed to the approver too
let mohsen: string, ashraf: string, omar: string, nancy: string, hr: string, heba: string, manar: string;
let mohsenEmp: string, mohsenUser: string, hebaUser: string;
let approved: string, approved2: string, approved3: string, pending: string, saleDeal: string;
let pdf: string, pdf2: string, pdf3: string, pdf4: string, pdf5: string, image: string, attachment: string;

before(async () => {
  [mohsen, ashraf, omar, nancy, hr, heba, manar] = await Promise.all(
    ["mohamed.mohsen@places-egy.com", "ahmed.ashraf@places-egy.com", "omar.gamal@places-egy.com", "nancy.eslam@places-egy.com", "hr.manager@places-egy.com", "hebasalah@places-egy.com", "manarahmed@places-egy.com"].map((e) => session(e)),
  );
  const emp = await prisma.employee.findFirstOrThrow({ where: { user: { email: "mohamed.mohsen@places-egy.com" } } });
  mohsenEmp = emp.id; mohsenUser = emp.userId;
  hebaUser = (await prisma.user.findUniqueOrThrow({ where: { email: "hebasalah@places-egy.com" } })).id;
  const lead = await prisma.lead.create({ data: { code: `L-K${stamp}`, name: C, phones: [`0104${stamp.slice(-8)}`], area: "التجمع الخامس", type: "Rent", channel: "Facebook", createdById: "e2e", assignedToId: mohsenEmp } });
  const deal = async (n: number, status: string, type = "Rent") => {
    const unit = await prisma.unit.create({ data: { code: `U-K${stamp}${n}`, type: type === "Rent" ? "Rent" : "Resale", project: `${C} ${n}`, area: "التجمع الخامس", space: 300, condition: "Finished", pdfStatus: "confirmed" } });
    return (await prisma.deal.create({ data: {
      code: `D-K${stamp}${n}`, leadId: lead.id, unitId: unit.id, type: type as never, space: 300, location: `${C} ${n}`, company: `${C} شركة ${n}`, source: "Facebook",
      status: status as never, commissionOwner: "50000", commissionClient: "0", closedAt: new Date(), createdById: "e2e",
      participants: { create: [{ employeeId: mohsenEmp, side: "BUYER" }] },
    } })).id;
  };
  approved = await deal(1, "APPROVED");
  approved2 = await deal(2, "PARTIALLY_COLLECTED");
  pending = await deal(3, "PENDING_REVIEW");
  approved3 = await deal(4, "APPROVED");
  saleDeal = await deal(5, "APPROVED", "Resale");
  // Operations uploads the written contracts; the salesperson his attachments
  const file = (n: string, mime: string, by = hebaUser) => prisma.file.create({ data: { key: `e2e/${stamp}-${n}`, name: `${C} ${n}`, mime, size: 100, status: "READY", uploadedById: by } });
  [pdf, pdf2, pdf3, pdf4, pdf5, image] = (await Promise.all([1, 2, 3, 4, 5].map((n) => file(`${n}.pdf`, "application/pdf")).concat(file("logo.png", "image/png")))).map((f) => f.id);
  attachment = (await file("سجل تجاري.png", "image/png", mohsenUser)).id;
});

after(async () => {
  const renewals = (await prisma.contract.findMany({ where: { deal: { code: { startsWith: `D-K${stamp}` } } }, select: { renewalLeadId: true } })).map((c) => c.renewalLeadId).filter((x): x is string => !!x);
  await prisma.notification.deleteMany({ where: { text: { contains: C } } });
  await prisma.contract.deleteMany({ where: { deal: { code: { startsWith: `D-K${stamp}` } } } });
  await prisma.deal.deleteMany({ where: { code: { startsWith: `D-K${stamp}` } } });
  await prisma.auditLog.deleteMany({ where: { entity: "Lead", entityId: { in: renewals } } });
  await prisma.lead.deleteMany({ where: { id: { in: renewals } } });
  await prisma.file.deleteMany({ where: { name: { startsWith: C } } });
  await prisma.lead.deleteMany({ where: { code: `L-K${stamp}` } });
  await prisma.unit.deleteMany({ where: { code: { startsWith: `U-K${stamp}` } } });
  await prisma.$disconnect();
});

const today = localDate(new Date());
const plus = (d: number) => new Date(Date.parse(`${today}T00:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10);
type Terms = Record<string, unknown>;
const rentTerms = (over: Terms = {}) => ({ kind: "rent", signedOn: "2026-11-01", startsOn: "2026-11-01", years: 1, months: 0, monthlyRent: "10000", everyMonths: 1, advanceMonths: 0, depositMonths: 0, escalations: [], ...over });
const body = (over: object = {}) => ({ dealId: approved, language: "ar", currency: "EGP", address: `${C} المعادي`, space: 300, first: { company: `${C} المالك` }, second: {}, terms: rentTerms(), ...over });
const ask = (cookie: string, b: object) => call("/contracts", { method: "POST", cookie, body: b });
const upload = (cookie: string, id: string, fileId: string) => call(`/contracts/${id}/upload`, { method: "POST", cookie, body: { fileId } });
/** Asked by Mohsen, uploaded by Heba: an active contract. */
async function active(b: object, fileId: string) {
  const r = await ask(mohsen, b);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const u = await upload(heba, r.body.id, fileId);
  assert.equal(u.status, 200, JSON.stringify(u.body));
  return u.body;
}

// client 29/11: signed 1/1/2027, rent from 1/3/2027, 7 years, 10,000 a month every 3 months, 2 months in advance,
// 2 months' deposit, +10% years 2–4, +15% years 5–7
const nancyTerms = rentTerms({ signedOn: "2027-01-01", startsOn: "2027-03-01", years: 7, everyMonths: 3, advanceMonths: 2, depositMonths: 2,
  escalations: [{ from: 2, to: 4, percent: 10 }, { from: 5, to: 7, percent: 15 }] });

test("permissions: HR and Inventory see no contracts; the Office Manager and Operations don't ask for one; sales and Finance don't upload", async () => {
  assert.equal((await call("/contracts", { cookie: hr })).status, 403);
  assert.equal((await call("/contracts", { cookie: manar })).status, 403);
  assert.equal((await ask(manar, body())).status, 403);
  assert.equal((await ask(nancy, body())).status, 403);
  assert.equal((await ask(heba, body())).status, 403);
  assert.equal((await call("/contracts", { cookie: heba })).status, 200);
});

test("«عقد جديد» offers the salesperson's approved deals with no contract yet, with their type", async () => {
  const form = await call("/contracts/form", { cookie: mohsen });
  assert.equal(form.status, 200);
  const mine = form.body.deals.filter((d: { code: string }) => d.code.startsWith(`D-K${stamp}`));
  assert.deepEqual(mine.map((d: { id: string }) => d.id).sort(), [approved, approved2, approved3, saleDeal].sort()); // not the pending one
  assert.equal(mine.find((d: { id: string }) => d.id === saleDeal).type, "Resale");
  assert.equal((await call("/contracts/form", { cookie: nancy })).status, 403);
});

test("refusals: a deal not approved yet, someone else's deal, a rent starting before it's signed, overlapping increase years", async () => {
  assert.equal((await ask(mohsen, body({ dealId: pending }))).status, 404);
  assert.equal((await ask(omar, body())).status, 404); // not his deal
  const early = await ask(mohsen, body({ terms: rentTerms({ startsOn: "2026-10-31" }) }));
  assert.equal(early.status, 400);
  assert.match(JSON.stringify(early.body), /بداية العقد لازم تبقى يوم الإمضاء أو بعده/);
  const overlap = await ask(mohsen, body({ terms: rentTerms({ years: 5, escalations: [{ from: 2, to: 4, percent: 10 }, { from: 4, to: 5, percent: 15 }] }) }));
  assert.equal(overlap.status, 400);
  assert.match(JSON.stringify(overlap.body), /سنين الزيادة متداخلة/);
  assert.equal((await ask(mohsen, body({ first: { email: "مش إيميل" } }))).status, 400);
});

let contractId: string, code: string;

test("client 29/11: the salesperson asks → Operations is told → the request previews Nancy's table; nothing collectable yet", async () => {
  const r = await ask(mohsen, body({ terms: nancyTerms, attachments: [attachment], language: "ar-en" }));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  contractId = r.body.id; code = r.body.code;
  assert.match(code, /^C-\d+$/);
  assert.equal(r.body.status, "Requested");
  assert.deepEqual([r.body.kind, r.body.language, r.body.currency, r.body.file], ["rent", "ar-en", "EGP", null]);
  assert.deepEqual(r.body.grace, { months: 2, days: 0 });
  assert.deepEqual([r.body.startsOn, r.body.endsOn, r.body.signedOn], ["2027-03-01", "2034-02-28", "2027-01-01"]);
  assert.equal(r.body.value, "1194741.96"); // the rent; the deposit apart
  assert.equal(r.body.deposit, "20000.00");
  assert.equal(r.body.nextYearValue, "242914.20"); // the renewal budget: year 7's rent × 12, no range after it
  assert.equal(r.body.installments.length, 30);
  assert.deepEqual(r.body.installments.slice(0, 3).map((i: { kind: string; dueOn: string; amount: string }) => [i.kind, i.dueOn, i.amount]),
    [["advance", "2027-01-01", "20000.00"], ["deposit", "2027-01-01", "20000.00"], ["installment", "2027-05-01", "30000.00"]]);
  assert.equal(r.body.attachments[0].name, `${C} سجل تجاري.png`);
  assert.equal(r.body.first.company, `${C} المالك`);
  assert.equal(await prisma.installment.count({ where: { contractId } }), 0); // the table is made on upload
  assert.ok(await prisma.auditLog.findFirst({ where: { module: "contracts", entityId: contractId, action: "request" } }));
  const told = await prisma.notification.findFirst({ where: { userId: hebaUser, event: "contract.request", text: { contains: C } } });
  assert.match(told!.text, new RegExp(`طلب عقد جديد على الصفقة D-K${stamp}1 .* · إيجار · ${code}`));
  assert.equal((await ask(mohsen, body())).status, 409); // one contract per deal

  // the «طلبات العقود» queue: Operations sees every request, another salesperson none of Mohsen's
  const queue = (cookie: string) => call(`/contracts?status=Requested&q=${encodeURIComponent(C)}`, { cookie });
  assert.deepEqual((await queue(heba)).body.items.map((c: { id: string }) => c.id), [contractId]);
  assert.equal((await queue(omar)).body.total, 0);
  assert.equal((await call(`/contracts/${contractId}/attachments/${attachment}`, { cookie: heba })).status, 200);
  assert.equal((await call(`/contracts/${contractId}/attachments/${attachment}`, { cookie: omar })).status, 404);
});

test("client 29/11: the requester fixes the request, audited with what it was; others can't", async () => {
  const r = await call(`/contracts/${contractId}`, { method: "PATCH", cookie: mohsen, body: { ...body({ terms: { ...nancyTerms, depositMonths: 3 }, language: "ar-en" }), dealId: undefined, address: `${C} التجمع` } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.deposit, "30000.00");
  assert.equal(r.body.address, `${C} التجمع`);
  const audit = await prisma.auditLog.findFirst({ where: { entityId: contractId, action: "update" }, orderBy: { at: "desc" } });
  assert.equal((audit!.before as { address: string }).address, `${C} المعادي`);
  assert.equal((await call(`/contracts/${contractId}`, { method: "PATCH", cookie: omar, body: { language: "ar", currency: "EGP", terms: nancyTerms } })).status, 404);
  assert.equal((await call(`/contracts/${contractId}`, { method: "PATCH", cookie: heba, body: { language: "ar", terms: nancyTerms } })).status, 403); // Operations fix through /data
});

test("client 29/11: «ارفع العقد» — Operations uploads the PDF, the contract is active with its table and goes back to the salesperson", async () => {
  assert.equal((await upload(mohsen, contractId, pdf)).status, 403);
  assert.equal((await upload(ashraf, contractId, pdf)).status, 403);
  assert.equal((await upload(heba, contractId, image)).status, 400); // a PDF
  const r = await upload(heba, contractId, pdf);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.status, "Active");
  assert.equal(r.body.file.name, `${C} 1.pdf`);
  assert.equal(r.body.value, "1194741.96");
  assert.equal(r.body.deposit, "30000.00");
  assert.equal(r.body.installments.length, 30);
  assert.ok(r.body.installments.every((i: { id: string }) => i.id));
  assert.equal(await prisma.installment.count({ where: { contractId, kind: "deposit" } }), 1);
  assert.ok(await prisma.auditLog.findFirst({ where: { entityId: contractId, action: "upload" } }));
  const back = await prisma.notification.findFirst({ where: { userId: mohsenUser, event: "contract.uploaded", text: { contains: C } } });
  assert.match(back!.text, new RegExp(`العقد بتاع D-K${stamp}1 .* اترفع · ${code}`));
  assert.equal((await upload(heba, contractId, pdf2)).status, 409); // once

  // after the upload: the requester no longer edits; Operations fixes the data, never the money (that's 2.2)
  assert.equal((await call(`/contracts/${contractId}`, { method: "PATCH", cookie: mohsen, body: { language: "ar", terms: nancyTerms } })).status, 400);
  const money = await call(`/contracts/${contractId}/data`, { method: "PATCH", cookie: heba, body: { language: "ar-en", terms: { ...nancyTerms, monthlyRent: "12000" } } });
  assert.equal(money.status, 400);
  assert.match(JSON.stringify(money.body), /تغيير قيمة العقد/);
  const fix = await call(`/contracts/${contractId}/data`, { method: "PATCH", cookie: nancy, body: { language: "ar-en", second: { company: `${C} المستأجر`, nationalId: "29001011234567" } } });
  assert.equal(fix.status, 200, JSON.stringify(fix.body));
  assert.equal(fix.body.second.company, `${C} المستأجر`);
  assert.equal(fix.body.value, "1194741.96");
  assert.equal(await prisma.auditLog.count({ where: { entityId: contractId, action: "update", userId: (await prisma.user.findUniqueOrThrow({ where: { email: "nancy.eslam@places-egy.com" } })).id } }), 1);
  // Operations doesn't collect or terminate
  assert.equal((await call(`/contracts/installments/${r.body.installments[0].id}/payments`, { method: "POST", cookie: heba, body: { amount: "1" } })).status, 403);
  assert.equal((await call(`/contracts/${contractId}/terminate`, { method: "POST", cookie: heba, body: { reason: "x" } })).status, 403);
});

let endingId: string;

test("«قرّبت تخلص» for an active rent with 90 days or less left", async () => {
  // a year's rent whose last day is 60 days from today
  const start = addMonths(plus(61), -12);
  const c = await active(body({ dealId: approved2, terms: rentTerms({ signedOn: start, startsOn: start }) }), pdf2);
  assert.equal(c.endsOn, plus(60));
  assert.equal(c.endingSoon, true);
  assert.equal(c.daysLeft, 60);
  assert.equal(c.installments.length, 12);
  assert.equal(c.installments[0].state, "late");
  assert.equal(c.installments[11].state, "due");
  const ending = await call(`/contracts?ending=true&q=${encodeURIComponent(C)}`, { cookie: ashraf });
  assert.deepEqual(ending.body.items.map((x: { id: string }) => x.id), [c.id]);
  endingId = c.id;
});

test("6.3 · M-11 2.4 · 7.1: 60 days left → one renewal alert to the salesperson and Finance, and a renewal lead with him; once", () => calendarLock(async () => {
  const ashrafUser = (await prisma.user.findUniqueOrThrow({ where: { email: "ahmed.ashraf@places-egy.com" } })).id;
  const mine = (userId: string) => prisma.notification.findMany({ where: { userId, event: "contract.renewal", text: { contains: C } } });
  const workday = await workingNow(); // the job rests on days off (a Friday run of the suite)
  await contractRenewalTick(workday);
  const c = await prisma.contract.findUniqueOrThrow({ where: { id: endingId } });
  assert.deepEqual(c.renewalAlerts.sort(), [60, 90]); // the 90 passed unseen: one alert, not two
  const lead = await prisma.lead.findUniqueOrThrow({ where: { id: c.renewalLeadId! } });
  assert.equal(lead.assignedToId, mohsenEmp);
  assert.equal(lead.budget!.toFixed(2), "120000.00"); // next year's value, no increase on this one
  assert.equal(lead.stage, "FRESH");
  const [told] = await mine(mohsenUser);
  assert.match(told!.text, new RegExp(`بينتهي بعد 60 يوم .* اتعمل ليد تجديد ${lead.code}`));
  assert.equal((await mine(ashrafUser)).length, 1);

  // the job's lead is audited like any other (CLAUDE.md: audit everything that creates)
  const audited = () => prisma.auditLog.count({ where: { entity: "Lead", entityId: lead.id, action: "create", userId: null } });
  assert.equal(await audited(), 1);

  await contractRenewalTick(workday); // again the same day: nothing new
  assert.equal((await mine(mohsenUser)).length, 1);
  assert.equal(await audited(), 1);
  assert.equal((await prisma.contract.findUniqueOrThrow({ where: { id: contractId } })).renewalAlerts.length, 0); // ends in 2034
}));

test("scope (M-11 4.1): the salesperson his clients' contracts, Finance and Operations all, another salesperson none", async () => {
  const q = `?q=${encodeURIComponent(C)}`;
  assert.equal((await call(`/contracts${q}`, { cookie: mohsen })).body.total, 2);
  assert.equal((await call(`/contracts${q}`, { cookie: ashraf })).body.total, 2);
  assert.equal((await call(`/contracts${q}`, { cookie: heba })).body.total, 2);
  assert.equal((await call(`/contracts${q}`, { cookie: omar })).body.total, 0);
  assert.equal((await call(`/contracts/${contractId}`, { cookie: omar })).status, 404);
  const url = await call(`/contracts/${contractId}/file`, { cookie: ashraf });
  assert.equal(url.status, 200);
  assert.match(url.body.url, /^https?:\/\//);
});

test("6.2: the tiles, the renewals card, the Aging and the calendar, in the caller's scope", async () => {
  const sum = await call("/contracts/summary", { cookie: omar });
  assert.equal(sum.status, 200);
  assert.equal(sum.body.renewals.some((r: { id: string }) => r.id === endingId), false); // not his
  const mine = (await call("/contracts/summary", { cookie: mohsen })).body;
  assert.ok(mine.renewals.some((r: { id: string; daysLeft: number }) => r.id === endingId && r.daysLeft === 60));
  assert.ok(mine.late.count >= 1);
  assert.ok(Number(mine.aging[3]) >= 20_000); // its first months, over 90 days late
  assert.equal((await call("/contracts/summary", { cookie: hr })).status, 403);

  const end = plus(60);
  const cal = await call(`/contracts/calendar?month=${end.slice(0, 7)}`, { cookie: mohsen });
  assert.equal(cal.status, 200);
  assert.ok(cal.body.byDay[end].some((x: { contractId: string; kind: string }) => x.contractId === endingId && x.kind === "end"));
  const may = await call("/contracts/calendar?month=2027-05", { cookie: mohsen });
  assert.ok(may.body.byDay["2027-05-01"].some((x: { contractId: string; amount: string }) => x.contractId === contractId && x.amount === "30000.00"));
  assert.equal((await call("/contracts/calendar?month=2026-13", { cookie: mohsen })).status, 400);
  assert.deepEqual((await call("/contracts/form", { cookie: mohsen })).body.deals.filter((d: { code: string }) => d.code.startsWith(`D-K${stamp}`)).map((d: { id: string }) => d.id).sort(), [approved3, saleDeal].sort());
});

const unitOf = async (dealId: string) => (await prisma.deal.findUniqueOrThrow({ where: { id: dealId }, select: { unitId: true } })).unitId;
/** The deal's unit as 2.9 leaves it once Manar confirmed the close. */
const closeUnit = async (dealId: string) => {
  const unitId = await unitOf(dealId);
  await prisma.unitLock.create({ data: { unitId, dealId, type: "Rent", status: "locked", lockedAt: new Date() } });
  await prisma.unit.update({ where: { id: unitId }, data: { status: "rented" } });
  return unitId;
};

test("6.4 · M-11 2.2: a new value waits for management, never the one who asked; approved, it is spread over the rent not paid (the deposit stays)", async () => {
  const admin = await session("ahmed.eslam@places-egy.com");
  const asked = await call(`/contracts/${contractId}/value`, { method: "POST", cookie: mohsen, body: { value: "1450000", reason: `${C} زيادة متفق عليها` } });
  assert.equal(asked.status, 200, JSON.stringify(asked.body));
  assert.equal(asked.body.value, "1194741.96"); // unchanged until approved
  assert.equal(asked.body.pending.value, "1450000.00");
  assert.equal((await call(`/contracts/${contractId}/value/decision`, { method: "POST", cookie: mohsen, body: { decision: "approve" } })).status, 403);

  const ok = await call(`/contracts/${contractId}/value/decision`, { method: "POST", cookie: admin, body: { decision: "approve" } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.value, "1450000.00");
  assert.equal(ok.body.pending, null);
  const rent = ok.body.installments.filter((i: { kind: string }) => i.kind !== "deposit");
  assert.deepEqual([...new Set(rent.map((i: { amount: string }) => i.amount))], ["50000.00"]); // nothing paid yet: 1,450,000 ÷ 29
  assert.equal(ok.body.deposit, "30000.00");
  const audit = await prisma.auditLog.findFirst({ where: { module: "contracts", entityId: contractId, action: "value" } });
  assert.equal((audit!.before as { value: string }).value, "1194741.96");

  await call(`/contracts/${contractId}/value`, { method: "POST", cookie: admin, body: { value: "1000000", reason: `${C} خصم` } });
  assert.equal((await call(`/contracts/${contractId}/value/decision`, { method: "POST", cookie: admin, body: { decision: "approve" } })).status, 403); // asked it himself
  // one request at a time: a second one doesn't silently replace the first
  assert.equal((await call(`/contracts/${contractId}/value`, { method: "POST", cookie: mohsen, body: { value: "900000", reason: `${C} تاني` } })).status, 409);
  // M-11 4.1 · 2.2: Finance records payments but may not change the value — neither ask, nor approve, nor refuse
  assert.equal((await call(`/contracts/${contractId}/value`, { method: "POST", cookie: ashraf, body: { value: "900000", reason: `${C} مالية` } })).status, 403);
  assert.equal((await call(`/contracts/${contractId}/value/decision`, { method: "POST", cookie: ashraf, body: { decision: "approve" } })).status, 403);
  const no = await call(`/contracts/${contractId}/value/decision`, { method: "POST", cookie: await session("mohamed.safwat@places-egy.com"), body: { decision: "reject" } });
  assert.equal(no.body.value, "1450000.00");
  assert.equal(no.body.pending, null);
});

test("6.4 · M-11 2.3 · 6.2: early termination records the reason and penalty and opens the unit again", async () => {
  const admin = await session("ahmed.eslam@places-egy.com");
  const unitId = await closeUnit(approved);
  assert.equal((await call(`/contracts/${contractId}/terminate`, { method: "POST", cookie: mohsen, body: { reason: "x" } })).status, 403);
  assert.equal((await call(`/contracts/${contractId}/terminate`, { method: "POST", cookie: ashraf, body: { reason: "x" } })).status, 403); // Finance doesn't terminate
  const asked = await call(`/contracts/${contractId}/value`, { method: "POST", cookie: mohsen, body: { value: "1000000", reason: `${C} قبل الفسخ` } });
  assert.equal(asked.status, 200, JSON.stringify(asked.body));
  const r = await call(`/contracts/${contractId}/terminate`, { method: "POST", cookie: admin, body: { reason: `${C} العميل نقل`, penalty: "20000" } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.status, "Terminated");
  assert.equal(r.body.penalty, "20000.00");
  assert.equal((await prisma.unit.findUniqueOrThrow({ where: { id: unitId } })).status, "available");
  assert.equal(await prisma.unitLock.count({ where: { unitId } }), 0);
  assert.equal((await call(`/contracts/${contractId}/terminate`, { method: "POST", cookie: admin, body: { reason: "تاني" } })).status, 400);
  // the value request died with the contract: nothing left to approve, the value and the table stay
  assert.equal(r.body.pending, null);
  assert.equal((await call(`/contracts/${contractId}/value/decision`, { method: "POST", cookie: admin, body: { decision: "approve" } })).status, 400);
  assert.equal((await call(`/contracts/${contractId}`, { cookie: admin })).body.value, "1450000.00");
  assert.equal((await call(`/contracts/${contractId}/data`, { method: "PATCH", cookie: heba, body: { language: "ar" } })).status, 400); // not running
});

test("6.4: a rent past its last day ends by itself (job) and its unit is open again", async () => {
  const start = addMonths(today, -12);
  const c = await active(body({ dealId: approved3, terms: rentTerms({ signedOn: start, startsOn: start, monthlyRent: "1000" }) }), pdf3);
  assert.equal(c.endsOn, plus(-1));
  const unitId = await closeUnit(approved3);
  const asked = await call(`/contracts/${c.id}/value`, { method: "POST", cookie: mohsen, body: { value: "10000", reason: `${C} قبل النهاية` } });
  assert.equal(asked.status, 200, JSON.stringify(asked.body));
  const before = (await call("/contracts/summary", { cookie: mohsen })).body;
  await contractExpiryTick();
  assert.equal((await prisma.contract.findUniqueOrThrow({ where: { id: c.id } })).status, "ENDED");
  assert.equal((await prisma.unit.findUniqueOrThrow({ where: { id: unitId } })).status, "available");
  await contractExpiryTick(); // again: nothing changes
  assert.equal(await prisma.auditLog.count({ where: { entityId: c.id, action: "ended" } }), 1);

  // M-11 3.2: its 12 unpaid installments are still arrears once it ended (other files' contracts may move by one or two)
  const after = (await call("/contracts/summary", { cookie: mohsen })).body;
  assert.ok(before.late.count - after.late.count < 12, `${before.late.count} → ${after.late.count}`);
  assert.ok(after.late.count >= 12);
  // an ended contract keeps its value: the request made while it ran can't be approved now
  const admin = await session("ahmed.eslam@places-egy.com");
  const late = await call(`/contracts/${c.id}/value/decision`, { method: "POST", cookie: admin, body: { decision: "approve" } });
  assert.equal(late.status, 400);
  assert.match(JSON.stringify(late.body), /العقد ده مش شغال/);
  assert.equal((await prisma.contract.findUniqueOrThrow({ where: { id: c.id } })).value.toFixed(2), "12000.00");
});

test("client 29/11 · sale in dollars: down payment + 8 quarterly installments; collected in pounds at the day's rate; never «ends» or renews", async () => {
  const terms = { kind: "sale", signedOn: plus(-1), price: "300000", cash: false, downPayment: "60000", count: 8, everyMonths: 3 };
  const month = plus(-1).slice(0, 7);
  const report = (cookie = mohsen) => call(`/contracts/collections?month=${month}`, { cookie }).then((r) => r.body);
  const [dueBefore, sumBefore] = [await report(), (await call("/contracts/summary", { cookie: mohsen })).body];
  const c = await active(body({ dealId: saleDeal, currency: "USD", terms }), pdf4);

  // client 29/11: dollars are never added to pounds — the pounds totals don't move, the dollar line has the 60,000
  const dueAfter = await report();
  assert.equal(dueAfter.due, dueBefore.due);
  assert.equal(Number(dueAfter.dueUsd) - Number(dueBefore.dueUsd), 60_000);
  const sumAfter = (await call("/contracts/summary", { cookie: mohsen })).body;
  assert.deepEqual([sumAfter.late.amount, sumAfter.aging], [sumBefore.late.amount, sumBefore.aging]);
  assert.equal(sumAfter.late.count, sumBefore.late.count + 1); // the late down payment counts, its dollars apart
  assert.equal(Number(sumAfter.usd.late) - Number(sumBefore.usd?.late ?? 0), 60_000);
  assert.equal(Number(sumAfter.usd.aging[0]) - Number(sumBefore.usd?.aging[0] ?? 0), 60_000);
  const cal = await call(`/contracts/calendar?month=${month}`, { cookie: mohsen });
  assert.deepEqual(cal.body.byDay[plus(-1)].filter((x: { contractId: string }) => x.contractId === c.id).map((x: { amount: string; currency: string }) => [x.amount, x.currency]), [["60000.00", "USD"]]);
  assert.deepEqual([c.kind, c.currency, c.status, c.value, c.endingSoon], ["sale", "USD", "Active", "300000.00", false]);
  assert.equal(c.installments.length, 9);
  assert.deepEqual([c.installments[0].kind, c.installments[0].amount, c.installments[1].amount, c.installments[8].dueOn], ["down", "60000.00", "30000.00", addMonths(plus(-1), 24)]);
  assert.equal(c.endsOn, addMonths(plus(-1), 24));

  const down = c.installments[0].id;
  const pay = (b: object) => call(`/contracts/installments/${down}/payments`, { method: "POST", cookie: ashraf, body: b });
  const noRate = await pay({ amount: "1000" });
  assert.equal(noRate.status, 400);
  assert.match(JSON.stringify(noRate.body), /سعر الدولار/);
  const paid = await pay({ amount: "1000", rate: "48.75" });
  assert.equal(paid.status, 201, JSON.stringify(paid.body));
  assert.deepEqual(paid.body.installments[0].payments.map((p: { amount: string; rate: string; amountEgp: string }) => [p.amount, p.rate, p.amountEgp]), [["1000.00", "48.75", "48750.00"]]);
  const audit = await prisma.auditLog.findFirst({ where: { entity: "InstallmentPayment", action: "create", after: { path: ["installmentId"], equals: down } } });
  assert.equal((audit!.after as { amountEgp: string }).amountEgp, "48750.00");
  const collected = await call(`/contracts/collections?month=${today.slice(0, 7)}`, { cookie: ashraf });
  const item = collected.body.items.find((x: { contractId: string }) => x.contractId === c.id);
  assert.deepEqual([item.amount, item.currency, item.amountEgp], ["1000.00", "USD", "48750.00"]);

  // a pound contract has no rate
  const ended = (await prisma.installment.findFirstOrThrow({ where: { contract: { deal: { id: approved3 } } } })).id;
  const egp = await call(`/contracts/installments/${ended}/payments`, { method: "POST", cookie: ashraf, body: { amount: "100", rate: "50" } });
  assert.equal(egp.status, 400);
  // a sale isn't in «قرّبت تخلص» nor ended by the job
  await contractExpiryTick();
  assert.equal((await prisma.contract.findUniqueOrThrow({ where: { id: c.id } })).status, "ACTIVE");
});

test("M-11 3.3 «اتجدد»: the uploaded contract of its renewal lead's deal marks the old one Renewed (out of the renewals)", async () => {
  const old = await prisma.contract.findUniqueOrThrow({ where: { id: endingId } });
  const unit = await prisma.unit.create({ data: { code: `U-K${stamp}9`, type: "Rent", project: `${C} 9`, area: "التجمع الخامس", space: 300, condition: "Finished", pdfStatus: "confirmed" } });
  const deal = await prisma.deal.create({ data: {
    code: `D-K${stamp}9`, leadId: old.renewalLeadId!, unitId: unit.id, type: "Rent", space: 300, location: `${C} 9`, company: `${C} شركة 9`, source: "Referral",
    status: "APPROVED", commissionOwner: "10000", commissionClient: "0", closedAt: new Date(), createdById: "e2e", participants: { create: [{ employeeId: mohsenEmp, side: "BUYER" }] },
  } });
  const r = await ask(mohsen, body({ dealId: deal.id }));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal((await prisma.contract.findUniqueOrThrow({ where: { id: endingId } })).status, "ACTIVE"); // a request doesn't renew yet
  const u = await upload(heba, r.body.id, pdf5);
  assert.equal(u.status, 200, JSON.stringify(u.body));
  assert.equal((await prisma.contract.findUniqueOrThrow({ where: { id: endingId } })).status, "RENEWED");
  assert.equal((await call(`/contracts/${endingId}`, { cookie: mohsen })).body.status, "Renewed");
  assert.ok(await prisma.auditLog.findFirst({ where: { entityId: endingId, action: "renewed" } }));
  assert.equal((await call("/contracts/summary", { cookie: mohsen })).body.renewals.some((x: { id: string }) => x.id === endingId), false);
});

test("one contract per deal: two requests at once (a double submit) make one; the other is the same 409, not a 500", async () => {
  const unit = await prisma.unit.create({ data: { code: `U-K${stamp}8`, type: "Rent", project: `${C} 8`, area: "التجمع الخامس", space: 300, condition: "Finished", pdfStatus: "confirmed" } });
  const leadId = (await prisma.lead.findFirstOrThrow({ where: { code: `L-K${stamp}` } })).id;
  const deal = await prisma.deal.create({ data: {
    code: `D-K${stamp}8`, leadId, unitId: unit.id, type: "Rent", space: 300, location: `${C} 8`, company: `${C} شركة 8`, source: "Facebook",
    status: "APPROVED", commissionOwner: "10000", commissionClient: "0", closedAt: new Date(), createdById: "e2e", participants: { create: [{ employeeId: mohsenEmp, side: "BUYER" }] },
  } });
  assert.equal((await ask(nancy, body({ dealId: deal.id }))).status, 403); // the Office Manager doesn't ask
  const both = await Promise.all([ask(mohsen, body({ dealId: deal.id })), ask(mohsen, body({ dealId: deal.id }))]);
  assert.deepEqual(both.map((r) => r.status).sort(), [201, 409], JSON.stringify(both.map((r) => r.body)));
  assert.equal(both.find((r) => r.status === 409)!.body.error, "الصفقة دي ليها عقد بالفعل");
  assert.equal(await prisma.contract.count({ where: { dealId: deal.id } }), 1);
});
