/**
 * «المستندات» as the one place for every document request (client, Nancy 2/12), against the real API and database:
 * Nancy (Office Manager) defines a type with its own boxes and sends it to Heba (Operations) to prepare; Mohamed Mohsen
 * (sales) requests it — the required boxes enforced by the server, optionally linked to his own lead; Heba sees the
 * task, uploads the PDF, and it's back in Mohsen's «مستنداتي». A person without «papers: create» gets 403. The two
 * built-in contracts: linked to a Done Deal the upload makes the contract with its installments; without a deal it's
 * only the document. And the deals page has no way to make a deal.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import type { PaperLink, PaperRow, TemplateView, TodayLine } from "@places/contracts";
import { call, mark, session } from "./helpers.ts";

const stamp = String(Date.now());
const NAME = `E2E مستند ${stamp}`;
mark(NAME);
let nancy: string, mohsen: string, heba: string, outsider: string;
let hebaUser: string, mohsenUser: string, outsiderUser: string, mohsenEmp: string;
let typeId: string, leadId: string, otherLead: string, dealId: string, rentType: string;
let pdf1: string, pdf2: string, pdf3: string, pdf4: string, pdf5: string, pdf6: string, scan: string;
const moreDeals: string[] = [];

before(async () => {
  [nancy, mohsen, heba, outsider] = await Promise.all(["nancy.eslam@places-egy.com", "mohamed.mohsen@places-egy.com", "hebasalah@places-egy.com", "mokhtar.gamal@places-egy.com"].map((e) => session(e)));
  const user = (email: string) => prisma.user.findUniqueOrThrow({ where: { email }, include: { employee: true } });
  const [h, m, b, o] = await Promise.all([user("hebasalah@places-egy.com"), user("mohamed.mohsen@places-egy.com"), user("mokhtar.gamal@places-egy.com"), user("omar.gamal@places-egy.com")]);
  hebaUser = h.id; mohsenUser = m.id; outsiderUser = b.id; mohsenEmp = m.employee!.id;
  // Mokhtar (Procurement) keeps «مستنداتي» but may not request (a per-person override in the matrix)
  await prisma.permissionOverride.upsert({ where: { userId_module: { userId: outsiderUser, module: "papers" } }, create: { userId: outsiderUser, module: "papers", actions: ["view"] }, update: { actions: ["view"] } });
  const lead = (n: number, emp: string) => prisma.lead.create({ data: { code: `L-DH${stamp}${n}`, name: `${NAME} ليد ${n}`, phones: [`0105${stamp.slice(-7)}${n}`], area: "التجمع الخامس", type: "Rent", channel: "Facebook", createdById: "e2e", assignedToId: emp } });
  leadId = (await lead(1, mohsenEmp)).id;
  otherLead = (await lead(2, o.employee!.id)).id; // Omar's: not Mohsen's to link
  const unit = await prisma.unit.create({ data: { code: `U-DH${stamp}`, type: "Rent", project: NAME, area: "التجمع الخامس", space: 200, condition: "Finished", pdfStatus: "confirmed" } });
  dealId = (await prisma.deal.create({ data: {
    code: `D-DH${stamp}`, leadId, unitId: unit.id, type: "Rent", space: 200, location: NAME, company: `${NAME} شركة`, source: "Facebook",
    status: "APPROVED", commissionOwner: "50000", commissionClient: "0", closedAt: new Date(), createdById: "e2e", participants: { create: [{ employeeId: mohsenEmp, side: "BUYER" }] },
  } })).id;
  const file = (n: string, mime: string, by: string) => prisma.file.create({ data: { key: `e2e/${stamp}-${n}`, name: `${NAME} ${n}`, mime, size: 100, status: "READY", uploadedById: by } }).then((f) => f.id);
  [pdf1, pdf2, pdf3, pdf4, pdf5, pdf6, scan] = await Promise.all([file("1.pdf", "application/pdf", hebaUser), file("2.pdf", "application/pdf", hebaUser), file("3.pdf", "application/pdf", hebaUser), file("4.pdf", "application/pdf", hebaUser),
    file("5.pdf", "application/pdf", hebaUser), file("6.pdf", "application/pdf", hebaUser), file("scan.png", "image/png", mohsenUser)]);
  rentType = (await prisma.wordTemplate.findFirstOrThrow({ where: { kind: "rent", archivedAt: null } })).id;
});

after(async () => {
  const docs = await prisma.wordDocument.findMany({ where: { OR: [{ templateId: typeId }, { userId: mohsenUser, createdAt: { gte: new Date(Number(stamp)) } }] }, select: { id: true } });
  const ids = [...docs.map((d) => d.id), ...(typeId ? [typeId] : [])];
  await prisma.auditLog.deleteMany({ where: { entityId: { in: ids } } });
  await prisma.notification.deleteMany({ where: { text: { contains: NAME } } });
  await prisma.wordDocument.deleteMany({ where: { id: { in: docs.map((d) => d.id) } } });
  if (typeId) await prisma.wordTemplate.deleteMany({ where: { id: typeId } });
  const contracts = await prisma.contract.findMany({ where: { dealId: { in: [dealId, ...moreDeals] } }, select: { id: true } });
  await prisma.auditLog.deleteMany({ where: { entityId: { in: contracts.map((c) => c.id) } } });
  await prisma.contract.deleteMany({ where: { dealId: { in: [dealId, ...moreDeals] } } });
  await prisma.deal.deleteMany({ where: { id: { in: [dealId, ...moreDeals] } } });
  await prisma.unit.deleteMany({ where: { code: `U-DH${stamp}` } });
  await prisma.lead.deleteMany({ where: { code: { startsWith: `L-DH${stamp}` } } });
  await prisma.file.deleteMany({ where: { name: { startsWith: NAME } } });
  await prisma.permissionOverride.deleteMany({ where: { userId: outsiderUser, module: "papers" } });
  await prisma.$disconnect();
});

const settings = (over: object = {}) => ({
  name: NAME, seeRoles: ["sales"], seeUserIds: [], prepareRoles: [], prepareUserIds: [hebaUser], mode: "notify", approverIds: [], notifyIds: [], stamp: false, active: true,
  fields: [
    { label: "اسم العميل", kind: "text", required: true },
    { label: "المبلغ", kind: "money", required: true },
    { label: "طريقة الدفع", kind: "choice", options: ["كاش", "شيك"] },
    { label: "صورة البطاقة", kind: "file" },
  ],
  ...over,
});
const ask = (cookie: string, body: object) => call("/papers", { method: "POST", cookie, body });

test("the Office Manager defines a type herself: its boxes, who requests it, who prepares it; sales may not", async () => {
  assert.equal((await call("/papers/templates", { method: "POST", cookie: mohsen, body: { name: NAME } })).status, 403);
  const r = await call("/papers/templates", { method: "POST", cookie: nancy, body: { name: NAME } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  typeId = (r.body as TemplateView).id;
  assert.equal((r.body as TemplateView).file, null);
  // no Word file: someone must prepare it
  assert.equal((await call(`/papers/templates/${typeId}`, { method: "PUT", cookie: nancy, body: settings({ prepareUserIds: [] }) })).status, 400);
  assert.equal((await call(`/papers/templates/${typeId}`, { method: "PUT", cookie: nancy, body: settings({ fields: [{ label: "x", kind: "choice", options: [] }] }) })).status, 400);
  const put = await call(`/papers/templates/${typeId}`, { method: "PUT", cookie: nancy, body: settings() });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  const v = put.body as TemplateView;
  assert.deepEqual(v.fields.map((f) => [f.id, f.label, f.kind, f.required]), [[1, "اسم العميل", "text", true], [2, "المبلغ", "money", true], [3, "طريقة الدفع", "choice", false], [4, "صورة البطاقة", "file", false]]);
  assert.equal(v.prepared, true);
  assert.ok(await prisma.auditLog.findFirst({ where: { entityId: typeId, action: "update" } }));
  // the client's starting types and the two contracts are there (migration 20261203330000)
  const all = (await call("/papers/templates/manage", { cookie: nancy })).body as TemplateView[];
  for (const n of ["عقد كوميشن باير", "عقد كوميشن سيلر", "إيصال استلام نقدية", "Draft Exclusive", "LOI عربي", "LOI إنجليزي"]) assert.ok(all.some((t) => t.name === n), n);
  assert.deepEqual(all.filter((t) => t.kind !== "custom").map((t) => t.kind).sort(), ["rent", "sale"]);
});

test("a request: 403 without «papers: create», the required boxes and kinds checked by the server, the link only to his own", async () => {
  const body = { templateId: typeId, values: { 1: "شركة المثال", 2: "25,000", 3: "كاش", 4: scan }, leadId };
  assert.equal((await ask(outsider, body)).status, 403);
  assert.equal((await ask(mohsen, { ...body, values: { 2: "25000" } })).status, 400); // «اسم العميل» is required
  const bad = await ask(mohsen, { ...body, values: { 1: "x", 2: "خمسة" } });
  assert.equal(bad.status, 400);
  assert.match(String(bad.body.error), /المبلغ/);
  assert.equal((await ask(mohsen, { ...body, values: { 1: "x", 2: "1", 3: "تحويل" } })).status, 400); // not on the list
  assert.equal((await ask(mohsen, { ...body, leadId: otherLead })).status, 404); // Omar's lead
  const links = (await call(`/papers/links?q=${encodeURIComponent(NAME)}`, { cookie: mohsen })).body as PaperLink[];
  assert.deepEqual(links.map((l) => l.id), [leadId]);
  const r = await ask(mohsen, body);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const d = r.body as PaperRow;
  assert.equal(d.status, "preparing");
  assert.equal(d.canDownload, false);
  assert.equal(d.link?.kind, "lead");
  assert.deepEqual(d.values.map((x) => [x.label, x.value]), [["اسم العميل", "شركة المثال"], ["المبلغ", "25000"], ["طريقة الدفع", "كاش"], ["صورة البطاقة", `${NAME} scan.png`]]);
  assert.equal((await prisma.file.findUniqueOrThrow({ where: { id: scan } })).entityId, d.id);
  // the link is optional
  const plain = await ask(mohsen, { templateId: typeId, values: { 1: "شركة تانية", 2: "100" } });
  assert.equal(plain.status, 201, JSON.stringify(plain.body));
  assert.equal((plain.body as PaperRow).link, null);
});

test("the preparer: the task in «مطلوب مني» and «مهامي النهارده», uploads the PDF, and it's the requester's; or refuses it", async () => {
  assert.equal((await call("/papers/assigned", { cookie: mohsen })).status, 403); // sales don't prepare
  const mine = ((await call("/papers/mine", { cookie: mohsen })).body as PaperRow[]).filter((x) => x.template.id === typeId);
  const [plain, linked] = mine; // newest first
  assert.ok(plain && linked);
  assert.equal((await call(`/papers/${linked.id}/file`, { cookie: mohsen })).status, 404); // nothing to download yet
  assert.equal((await call(`/papers/${linked.id}/files/${scan}`, { cookie: heba })).status, 200); // the preparer reads its file box
  assert.equal((await call(`/papers/${linked.id}/files/${scan}`, { cookie: outsider })).status, 404);
  const tasks = (await call("/papers/assigned", { cookie: heba })).body as PaperRow[];
  assert.ok(tasks.some((x) => x.id === linked.id && x.canPrepare));
  assert.ok(((await call("/home/papers", { cookie: heba })).body as TodayLine[]).some((l) => l.kind === "paperPrepare" && l.id === linked.id));
  assert.ok(await prisma.notification.findFirst({ where: { userId: hebaUser, event: "paper.prepare", text: { contains: linked.code } } }));

  assert.equal((await call(`/papers/${linked.id}/prepare`, { method: "POST", cookie: heba, body: { fileId: scan } })).status, 400); // not hers, not a PDF
  const up = await call(`/papers/${linked.id}/prepare`, { method: "POST", cookie: heba, body: { fileId: pdf1 } });
  assert.equal(up.status, 200, JSON.stringify(up.body));
  assert.equal((up.body as PaperRow).status, "ready");
  assert.equal((await call(`/papers/${linked.id}/prepare`, { method: "POST", cookie: heba, body: { fileId: pdf2 } })).status, 400); // done already
  const back = ((await call("/papers/mine", { cookie: mohsen })).body as PaperRow[]).find((x) => x.id === linked.id)!;
  assert.equal(back.status, "ready");
  assert.equal(back.canDownload, true);
  assert.equal(back.preparedBy, (await prisma.employee.findFirstOrThrow({ where: { userId: hebaUser } })).name);
  assert.equal((await call(`/papers/${linked.id}/file`, { cookie: mohsen })).status, 200);
  assert.ok(await prisma.notification.findFirst({ where: { userId: mohsenUser, event: "paper.ready", text: { contains: linked.code } } }));
  assert.ok(await prisma.auditLog.findFirst({ where: { entityId: linked.id, action: "prepare", userId: hebaUser } }));

  assert.equal((await call(`/papers/${plain.id}/reject`, { method: "POST", cookie: heba, body: { note: "" } })).status, 400);
  const no = await call(`/papers/${plain.id}/reject`, { method: "POST", cookie: heba, body: { note: "ناقص بيانات" } });
  assert.equal(no.status, 200, JSON.stringify(no.body));
  assert.equal((no.body as PaperRow).status, "rejected");
  assert.ok(await prisma.notification.findFirst({ where: { userId: mohsenUser, event: "paper.ready", text: { contains: "ناقص بيانات" } } }));
});

test("editing a type later doesn't break the old requests: they keep the boxes they were asked with", async () => {
  const put = await call(`/papers/templates/${typeId}`, { method: "PUT", cookie: nancy, body: settings({ fields: [{ id: 2, label: "القيمة", kind: "money", required: true }, { label: "ملاحظات", kind: "text" }] }) });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  assert.deepEqual((put.body as TemplateView).fields.map((f) => [f.id, f.label]), [[2, "القيمة"], [5, "ملاحظات"]]); // a new box: the next number
  const old = ((await call("/papers/mine", { cookie: mohsen })).body as PaperRow[]).filter((x) => x.template.id === typeId).at(-1)!;
  assert.deepEqual(old.values.map((x) => x.label), ["اسم العميل", "المبلغ", "طريقة الدفع", "صورة البطاقة"]);
});

const contract = { language: "ar", currency: "EGP", first: { company: `${NAME} المالك` }, second: {}, terms: { kind: "rent", signedOn: "2026-12-01", startsOn: "2027-01-01", years: 1, months: 0, monthlyRent: "10000", everyMonths: 3, advanceMonths: 0, depositMonths: 1, escalations: [] } };

test("«عقد إيجار» in Documents: linked to a Done Deal the uploaded contract has its installments; without a deal it's only the document", async () => {
  const deals = (await call("/papers/deals", { cookie: mohsen })).body as PaperLink[];
  assert.ok(deals.some((d) => d.id === dealId));
  assert.equal((await ask(mohsen, { templateId: rentType, contract: { ...contract, terms: { ...contract.terms, kind: "sale" } } })).status, 400); // a rent type
  const r = await ask(mohsen, { templateId: rentType, dealId, contract });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const d = r.body as PaperRow;
  assert.equal(d.status, "preparing");
  assert.equal(d.contract?.terms.kind, "rent");
  assert.equal((await ask(mohsen, { templateId: rentType, dealId, contract })).status, 409); // one open request per deal
  const up = await call(`/papers/${d.id}/prepare`, { method: "POST", cookie: heba, body: { fileId: pdf3 } });
  assert.equal(up.status, 200, JSON.stringify(up.body));
  const made = (up.body as PaperRow).contractId;
  assert.ok(made);
  const c = await prisma.contract.findUniqueOrThrow({ where: { id: made }, include: { installments: true } });
  assert.equal(c.status, "ACTIVE");
  assert.equal(c.dealId, dealId);
  assert.equal(c.createdById, mohsenUser); // the requester asked for it
  assert.equal(c.installments.length, 5); // 4 quarters + the deposit
  assert.equal(c.fileId, pdf3);
  assert.equal((await call(`/contracts/${made}`, { cookie: mohsen })).status, 200); // on in «العقود والتحصيل»

  const before = await prisma.contract.count();
  const free = await ask(mohsen, { templateId: rentType, contract });
  assert.equal(free.status, 201, JSON.stringify(free.body));
  const done = await call(`/papers/${(free.body as PaperRow).id}/prepare`, { method: "POST", cookie: heba, body: { fileId: pdf4 } });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal((done.body as PaperRow).contractId, null);
  assert.equal(await prisma.contract.count({ where: { fileId: pdf4 } }), 0);
  assert.ok((await prisma.contract.count()) <= before + 1); // nothing of ours (others' tests may add theirs meanwhile)
  assert.equal((await call(`/papers/${(free.body as PaperRow).id}/file`, { cookie: mohsen })).status, 200);
});

test("a contract that can't be made leaves the request waiting for its preparer; an upload and a refusal at once: the request and its contract go together", async () => {
  const unitId = (await prisma.unit.findUniqueOrThrow({ where: { code: `U-DH${stamp}` } })).id;
  const deal = async (n: number) => {
    const lead = await prisma.lead.create({ data: { code: `L-DH${stamp}${n}`, name: `${NAME} ليد ${n}`, phones: [`0105${stamp.slice(-7)}${n}`], area: "التجمع الخامس", type: "Rent", channel: "Facebook", createdById: "e2e", assignedToId: mohsenEmp } });
    const d = await prisma.deal.create({ data: {
      code: `D-DH${stamp}${n}`, leadId: lead.id, unitId, type: "Rent", space: 200, location: NAME, company: `${NAME} شركة ${n}`, source: "Facebook",
      status: "APPROVED", commissionOwner: "50000", commissionClient: "0", closedAt: new Date(), createdById: "e2e", participants: { create: [{ employeeId: mohsenEmp, side: "BUYER" }] },
    } });
    moreDeals.push(d.id);
    return d.id;
  };
  // the deal was cancelled after the request: no contract, and the request is still Heba's to prepare (never «ready» without it)
  const gone = await deal(3);
  const r = await ask(mohsen, { templateId: rentType, dealId: gone, contract });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  await prisma.deal.update({ where: { id: gone }, data: { status: "CANCELLED" } });
  const failed = await call(`/papers/${(r.body as PaperRow).id}/prepare`, { method: "POST", cookie: heba, body: { fileId: pdf5 } });
  assert.equal(failed.status, 404, JSON.stringify(failed.body));
  const kept = await prisma.wordDocument.findUniqueOrThrow({ where: { id: (r.body as PaperRow).id } });
  assert.deepEqual([kept.status, kept.resultFileId, kept.contractId], ["preparing", null, null]);
  assert.equal(await prisma.contract.count({ where: { dealId: gone } }), 0);

  // whichever is first, the request is ready with its contract, or refused with none (never refused with a contract made)
  const both = await deal(4);
  const s = await ask(mohsen, { templateId: rentType, dealId: both, contract });
  assert.equal(s.status, 201, JSON.stringify(s.body));
  const id = (s.body as PaperRow).id;
  const [up, no] = await Promise.all([
    call(`/papers/${id}/prepare`, { method: "POST", cookie: heba, body: { fileId: pdf6 } }),
    call(`/papers/${id}/reject`, { method: "POST", cookie: heba, body: { note: "ناقص بيانات" } }),
  ]);
  // the one that loses gets 400 (it read the request after the other's commit) or 409 (it read it before)
  assert.ok((up.status === 200) !== (no.status === 200) && [up.status, no.status].every((x) => [200, 400, 409].includes(x)), JSON.stringify([up.status, up.body, no.status, no.body]));
  const doc = await prisma.wordDocument.findUniqueOrThrow({ where: { id } });
  const made = await prisma.contract.findMany({ where: { dealId: both }, select: { id: true } });
  assert.deepEqual([doc.status, doc.contractId, made.length], up.status === 200 ? ["ready", made[0]?.id, 1] : ["rejected", null, 0]);
});

test("deals: no deal is made from the deals page — POST /deals needs its lead (the drawer's Done Deal)", async () => {
  const r = await call("/deals", { method: "POST", cookie: mohsen, body: { unitId: "x", space: 100, type: "Rent" } });
  assert.equal(r.status, 400);
});
