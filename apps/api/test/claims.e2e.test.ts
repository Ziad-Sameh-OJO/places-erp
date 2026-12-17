/**
 * 12.12 + 9.17 against the real API: the stamp and signature (Super Admin only) land on the voucher PDF; the entities'
 * bank details and the templates are edited and reset; a claim goes requested → issued → client approved → e-invoice
 * → collected, which posts a 100,000 receive voucher on a commission line and makes the cash receipt RC-<n>.
 * Mohamed Mohsen = sales (asks), Ahmed Ashraf = accountant, the Super Admin. Its own safe and revenue line (prefix).
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { API, call, session } from "./helpers.ts";
import { balance, cleanFinance, fresh } from "./finance-helpers.ts";

const up = await fetch(process.env.S3_ENDPOINT ?? "http://localhost:9000").then(() => true, () => false);
const skip = !up && !process.env.CI ? "file storage isn't running (pnpm files:local or pnpm infra:up)" : false;
const START = new Date();
const P = `E2E claims ${START.getTime()}`;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
let acc: string, sales: string, admin: string;
let safe: { id: string }, income: { id: string };
let stampBefore: unknown;

before(async () => {
  const adminEmail = (await prisma.user.findFirstOrThrow({ where: { roles: { some: { role: { key: "admin" } } } }, select: { email: true } })).email;
  [acc, sales, admin] = await Promise.all(["ahmed.ashraf@places-egy.com", "mohamed.mohsen@places-egy.com", adminEmail].map((e) => session(e)));
  safe = await fresh(acc, P, "112", "بنك");
  income = await fresh(acc, P, "41", "عمولات");
  stampBefore = (await prisma.setting.findUnique({ where: { key: "stamp" } }))?.value;
});
after(async () => {
  const made = await prisma.claim.findMany({ where: { company: { startsWith: P } }, select: { id: true, no: true } });
  const claims = made.map((c) => c.id);
  // «الفاتورة الإلكترونية للمطالبة CL-1 اترفعت» names the claim by its number only
  await prisma.notification.deleteMany({ where: { createdAt: { gte: START }, OR: made.map((c) => ({ text: { contains: `CL-${c.no} ` } })) } });
  await prisma.auditLog.deleteMany({ where: { entityId: { in: claims } } });
  await prisma.claim.deleteMany({ where: { id: { in: claims } } });
  const entities = (await prisma.entity.findMany({ where: { name: { startsWith: P } }, select: { id: true } })).map((e) => e.id);
  await prisma.auditLog.deleteMany({ where: { entityId: { in: entities } } });
  await prisma.entity.deleteMany({ where: { id: { in: entities } } });
  await cleanFinance(P, START);
  if (stampBefore === undefined) await prisma.setting.deleteMany({ where: { key: "stamp" } });
  else await prisma.setting.update({ where: { key: "stamp" }, data: { value: stampBefore as object } });
  await prisma.$disconnect();
});

const pdf = async (path: string, cookie: string) => {
  const r = await fetch(`${API}${path}`, { headers: { cookie } });
  return { status: r.status, type: r.headers.get("content-type"), body: Buffer.from(await r.arrayBuffer()).toString("latin1") };
};

test("12.12 settings: everyone with «master» reads; only the Super Admin sets the stamp; sales can't edit", async () => {
  const s = await call("/settings/documents", { cookie: acc });
  assert.equal(s.status, 200);
  assert.deepEqual(s.body.entities.map((e: { id: string }) => e.id), ["places", "zrain"]);
  assert.deepEqual(s.body.templates.map((t: { kind: string }) => t.kind), ["claim", "receipt", "installment"]);
  assert.equal((await call("/settings/documents", { cookie: sales })).status, 403);
  // the accountant has «master: edit» but isn't the Super Admin
  assert.equal((await call("/settings/stamp", { method: "PUT", cookie: acc, body: { kind: "stamp", fileId: null } })).status, 403);
  assert.equal((await call("/settings/stamp", { method: "PUT", cookie: sales, body: { kind: "stamp", fileId: null } })).status, 403);
  assert.equal((await call("/settings/stamp", { method: "PUT", cookie: admin, body: { kind: "stamp", fileId: null } })).status, 204);
  assert.equal((await call("/settings/entities/zrain", { method: "PUT", cookie: sales, body: { bank: "x", accountName: "", accountNo: "", iban: "" } })).status, 403);
  // the bank details printed on claims (the client pays into them): the Super Admin only, not «master: edit» (M-13 2.2)
  const z = s.body.entities.find((e: { id: string }) => e.id === "zrain");
  const same = { bank: z.bank, accountName: z.accountName, accountNo: z.accountNo, iban: z.iban };
  assert.equal((await call("/settings/entities/zrain", { method: "PUT", cookie: acc, body: { ...same, iban: "EG000000000000000000000000000" } })).status, 403);
  assert.equal((await call("/settings/entities/zrain", { method: "PUT", cookie: admin, body: same })).status, 204);
  await prisma.auditLog.deleteMany({ where: { entity: "Entity", entityId: "zrain", at: { gte: START } } });
});

test("12.12 templates: edited, audited, previewed as a PDF, and «رجّع الافتراضي»", async () => {
  const body = { title: "مطالبة مالية", body: `${P} السادة / {الشركة} · {المبلغ_بالحروف}`, closing: "شكراً" };
  assert.equal((await call("/settings/templates/claim", { method: "PUT", cookie: acc, body })).status, 204);
  const t = (await call("/settings/documents", { cookie: acc })).body.templates.find((x: { kind: string }) => x.kind === "claim");
  assert.equal(t.custom, true);
  assert.equal(t.body, body.body);
  assert.ok(await prisma.auditLog.findFirst({ where: { entity: "DocTemplate", entityId: "claim", at: { gte: START } } }));
  const p = await pdf("/settings/templates/claim/preview", acc);
  assert.equal(p.status, 200);
  assert.ok(p.body.startsWith("%PDF-"));
  assert.equal((await call("/settings/templates/claim", { method: "DELETE", cookie: acc })).status, 204);
  assert.equal((await call("/settings/documents", { cookie: acc })).body.templates[0].custom, false);
  assert.equal((await call("/settings/templates/claim", { method: "PUT", cookie: sales, body })).status, 403);
});

test("9.17 the whole claim: requested → issued → client approved → e-invoice → collected with the receipt", async () => {
  const claim = { company: `${P} شركة النيل`, unit: "U-101", unitInfo: "Mivida · مبنى B4 · الدور 2 · 95 م²", amount: "100000", side: "client", kind: "عمولة تأجير", entityId: "places" };
  assert.equal((await call("/claims", { method: "POST", cookie: acc, body: claim })).status, 403); // the accountant doesn't ask for claims
  const c = await call("/claims", { method: "POST", cookie: sales, body: claim });
  assert.equal(c.status, 201);
  assert.equal(c.body.status, "requested");
  const id = c.body.id as string;

  assert.equal((await call(`/claims/${id}/issue`, { method: "POST", cookie: sales })).status, 403);
  assert.equal((await pdf(`/claims/${id}/pdf`, sales)).status, 400); // not issued yet
  assert.equal((await call(`/claims/${id}/issue`, { method: "POST", cookie: acc })).status, 204);
  assert.equal((await call(`/claims/${id}/issue`, { method: "POST", cookie: acc })).status, 400); // already issued
  const doc = await pdf(`/claims/${id}/pdf?doc=claim`, sales);
  assert.equal(doc.status, 200);
  assert.equal(doc.type, "application/pdf");
  assert.ok(await prisma.notification.findFirst({ where: { text: { contains: `جاهزة · ابعتها لـ ${P}` } } }));

  assert.equal((await call(`/claims/${id}/client-approved`, { method: "POST", cookie: admin })).status, 404); // not the one who asked
  assert.equal((await call(`/claims/${id}/client-approved`, { method: "POST", cookie: sales })).status, 204);
  assert.equal((await call(`/claims/${id}/einvoice`, { method: "POST", cookie: sales, body: { no: "EG-1", date: "2026-11-01" } })).status, 403);
  assert.equal((await call(`/claims/${id}/einvoice`, { method: "POST", cookie: acc, body: { no: "EG-2026-001245", date: "2026-11-01" } })).status, 200);
  assert.equal((await call(`/claims/${id}/ask-receipt`, { method: "POST", cookie: sales })).status, 204);
  assert.equal((await pdf(`/claims/${id}/pdf?doc=receipt`, sales)).status, 400); // not collected yet

  const before = await balance(acc, income.id);
  assert.equal((await call(`/claims/${id}/collect`, { method: "POST", cookie: admin, body: { toId: safe.id, accountId: income.id } })).status, 403);
  // «اتحصّلت» pressed twice at once: one receive voucher; the other is refused (409 if it raced, 400 if it came after)
  const twice = (await Promise.all([1, 2].map(() => call(`/claims/${id}/collect`, { method: "POST", cookie: acc, body: { toId: safe.id, accountId: income.id } })))).map((r) => r.status).sort();
  assert.equal(twice[0], 204);
  assert.ok([400, 409].includes(twice[1]!), String(twice[1]));
  assert.equal(await balance(acc, income.id), before + 100_000_00);
  assert.equal(await balance(acc, safe.id), 100_000_00);

  const mine = (await call("/claims?status=paid", { cookie: sales })).body;
  const paid = mine.items.find((x: { id: string }) => x.id === id);
  assert.equal(paid.status, "paid");
  assert.match(paid.receiptNo, /^RC-\d+$/);
  assert.equal(paid.einvoice.no, "EG-2026-001245");
  assert.match(paid.move.no, /^MV-\d+$/);
  const move = await prisma.treasuryMove.findUniqueOrThrow({ where: { id: paid.move.id } });
  assert.equal(move.kind, "receive");
  assert.equal(move.ref, paid.no);
  assert.equal(move.amount.toFixed(2), "100000.00");
  assert.equal((await prisma.claim.findUniqueOrThrow({ where: { id } })).payMethod, "تحويل بنكي");
  assert.equal((await pdf(`/claims/${id}/pdf?doc=receipt`, sales)).status, 200);
  // the admin (finance view) sees it; the steps were audited
  assert.ok((await call("/claims?status=all", { cookie: admin })).body.items.some((x: { id: string }) => x.id === id));
  assert.equal(await prisma.auditLog.count({ where: { entity: "Claim", entityId: id } }), 6);
});

test("9.17 an e-invoice number already on another claim is saved with a warning, not refused (client 29/11 «نحذر بس»)", async () => {
  const claim = { company: `${P} شركة مكررة`, unit: "U-7", unitInfo: "Mivida · مبنى A1", amount: "5000", side: "client", kind: "عمولة بيع", entityId: "places" };
  const invoice = `EG-${START.getTime()}`;
  const ids: string[] = [];
  for (let i = 0; i < 2; i++) {
    const c = await call("/claims", { method: "POST", cookie: sales, body: claim });
    assert.equal(c.status, 201);
    ids.push(c.body.id);
    assert.equal((await call(`/claims/${c.body.id}/issue`, { method: "POST", cookie: acc })).status, 204);
  }
  const first = await call(`/claims/${ids[0]}/einvoice`, { method: "POST", cookie: acc, body: { no: invoice, date: "2026-11-01" } });
  assert.equal(first.status, 200);
  assert.equal(first.body.warning, undefined);
  const firstNo = (await prisma.claim.findUniqueOrThrow({ where: { id: ids[0]! } })).no;
  const second = await call(`/claims/${ids[1]}/einvoice`, { method: "POST", cookie: acc, body: { no: invoice, date: "2026-11-01" } });
  assert.equal(second.status, 200);
  assert.equal(second.body.warning, `رقم الفاتورة ده متسجّل قبل كده على المطالبة CL-${firstNo}`);
  assert.equal((await prisma.claim.findUniqueOrThrow({ where: { id: ids[1]! } })).einvoiceNo, invoice); // saved anyway
  assert.equal((await call(`/claims/${ids[1]}/einvoice`, { method: "POST", cookie: sales, body: { no: invoice, date: "2026-11-01" } })).status, 403);
});

test("9.17 two different claims collected at the same moment: both go through with two receipt numbers (no 500)", async () => {
  const ids: string[] = [];
  for (const n of [1, 2]) {
    const c = await call("/claims", { method: "POST", cookie: sales, body: { company: `${P} سباق ${n}`, unit: `U-${n}`, unitInfo: "x", amount: "1000", side: "client", kind: "عمولة بيع", entityId: "places" } });
    assert.equal(c.status, 201);
    assert.equal((await call(`/claims/${c.body.id}/issue`, { method: "POST", cookie: acc })).status, 204);
    ids.push(c.body.id);
  }
  const done = await Promise.all(ids.map((id) => call(`/claims/${id}/collect`, { method: "POST", cookie: acc, body: { toId: safe.id, accountId: income.id } })));
  assert.deepEqual(done.map((r) => r.status), [204, 204], JSON.stringify(done.map((r) => r.body)));
  const nos = (await prisma.claim.findMany({ where: { id: { in: ids } }, select: { receiptNo: true } })).map((c) => c.receiptNo);
  assert.equal(new Set(nos).size, 2);
  assert.ok(nos.every((n) => n !== null));
});

test("client 2/12 «المطالبة باسم»: finance / the Office Manager add another company and correct its name; a claim goes out under it", async () => {
  assert.equal((await call("/settings/entities", { method: "POST", cookie: sales, body: { name: `${P} شركة تالتة` } })).status, 403);
  const r = await call("/settings/entities", { method: "POST", cookie: acc, body: { name: `${P} شركة تالتة` } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal((await call("/settings/entities", { method: "POST", cookie: acc, body: { name: `${P} شركة تالتة` } })).status, 409); // once
  const id = r.body.id as string;
  const nancy = await session("nancy.eslam@places-egy.com");
  assert.equal((await call(`/settings/entities/${id}/name`, { method: "PUT", cookie: nancy, body: { name: `${P} شركة تالتة للدعاية` } })).status, 204);
  assert.equal((await call(`/settings/entities/places/name`, { method: "PUT", cookie: sales, body: { name: "x" } })).status, 403);
  const list = (await call("/claims?status=open", { cookie: sales })).body.entities as Array<{ id: string; name: string }>;
  assert.ok(list.some((e) => e.id === id && e.name === `${P} شركة تالتة للدعاية`));
  const c = await call("/claims", { method: "POST", cookie: sales, body: { company: `${P} زي ما هتتكتب`, unit: "U-3", unitInfo: "x", amount: "1000", side: "owner", kind: "عمولة بيع", entityId: id } });
  assert.equal(c.status, 201, JSON.stringify(c.body));
  assert.deepEqual([c.body.entity.name, c.body.company, c.body.side], [`${P} شركة تالتة للدعاية`, `${P} زي ما هتتكتب`, "owner"]);
  assert.equal(await prisma.auditLog.count({ where: { entity: "Entity", entityId: id } }), 2);
});

test("9.17 a rejected claim stops there, with the reason to the one who asked", async () => {
  const c = await call("/claims", { method: "POST", cookie: sales, body: { company: `${P} مرفوضة`, unit: "U-1", unitInfo: "x", amount: "5000", side: "owner", kind: "عمولة بيع", entityId: "zrain" } });
  assert.equal((await call(`/claims/${c.body.id}/reject`, { method: "POST", cookie: acc, body: { why: "" } })).status, 400);
  assert.equal((await call(`/claims/${c.body.id}/reject`, { method: "POST", cookie: acc, body: { why: `${P} المبلغ غلط` } })).status, 204);
  assert.equal((await call(`/claims/${c.body.id}/issue`, { method: "POST", cookie: acc })).status, 400);
  assert.ok(await prisma.notification.findFirst({ where: { text: { contains: `${P} المبلغ غلط` } } }));
  // another salesperson's claims aren't in your list
  assert.ok((await call("/claims?status=all", { cookie: sales })).body.items.every((x: { by: { id: string } }) => x.by.id === c.body.by.id));
});

test("12.12 the stamp and signature are printed on the voucher's PDF", { skip }, async () => {
  const up1 = await call("/files/uploads", { method: "POST", cookie: admin, body: { name: "stamp.png", mime: "image/png", size: PNG.length } });
  await fetch(up1.body.url, { method: "PUT", headers: up1.body.headers, body: PNG });
  await call(`/files/${up1.body.id}/complete`, { method: "POST", cookie: admin });
  assert.equal((await call("/settings/stamp", { method: "PUT", cookie: admin, body: { kind: "stamp", fileId: up1.body.id } })).status, 204);
  const m = await call("/finance/moves", { method: "POST", cookie: acc, body: { kind: "receive", toId: safe.id, accountId: (await fresh(acc, P, "42", "إيراد")).id, amount: "10", party: "x", memo: `${P} ختم` } });
  const v = await pdf(`/finance/moves/${m.body.move.id}/pdf`, admin);
  assert.equal(v.status, 200);
  assert.match(v.body, /\/Subtype\s*\/Image/);
  assert.equal((await pdf(`/finance/moves/${m.body.move.id}/pdf`, sales)).status, 403);
  await prisma.file.delete({ where: { id: up1.body.id } });
});
