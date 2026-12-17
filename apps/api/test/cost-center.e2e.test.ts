/**
 * 9.6 · 9.10 · client 2/12 against the real API and database, on a campaign, a salesperson and his TL of our own: a 30,000
 * campaign with 2 Qualified leads (and 1 not), a deal on one of them, the Buyer at a 30% scheme. The client's own example
 * is collected in one go: 1,000,000 with VAT 100,000, income tax 50,000, external commissions 50,000, charity 3% and the
 * TL 6% → NET 800,000; one balanced entry books every part to its account; the Cost Center shows revenue 850,000,
 * marketing 15,000 and the commissions. Cancelling the deal reverses the entry and takes it off the report.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { EXTERNAL_COMMISSION_DUE_NAME } from "@places/domain";
import { balance } from "./finance-helpers.ts";
import { call, mark, session } from "./helpers.ts";
import { cents, cleanFinance, fresh } from "./finance-helpers.ts";

const stamp = String(Date.now());
const C = `E2E-CC ${stamp}`;
const since = new Date();
let mohsen: string, nancy: string, ashraf: string, admin: string;
let dealId: string, campaignId: string, bankId: string, revenueId: string, buyer: { userId: string; id: string }, tl: { userId: string; id: string }, hadOpsPct = true, paymentId: string;
mark(stamp); // «D-CC… اتحصّلت بالكامل» to finance, the review mails

before(async () => {
  [mohsen, nancy, ashraf, admin] = await Promise.all(["mohamed.mohsen@places-egy.com", "nancy.eslam@places-egy.com", "ahmed.ashraf@places-egy.com", "ahmed.eslam@places-egy.com"].map((e) => session(e)));
  hadOpsPct = !!(await prisma.setting.findUnique({ where: { key: "opsCommissionPct" } }));
  const t = await prisma.user.create({
    data: { email: `e2e-cc-tl-${stamp}@cost-center.test`, status: "ACTIVE", employee: { create: { name: `${C} tl`, jobTitle: "Team Leader", department: "Sales", salary: 0 } } },
    include: { employee: true },
  });
  tl = { userId: t.id, id: t.employee!.id };
  const u = await prisma.user.create({
    data: { email: `e2e-cc-${stamp}@cost-center.test`, status: "ACTIVE", employee: { create: { name: `${C} buyer`, jobTitle: "Sales", department: "Sales", salary: 0, commissionPct: 30, teamLeaderId: tl.id } } },
    include: { employee: true },
  });
  buyer = { userId: u.id, id: u.employee!.id };
  campaignId = (await prisma.campaign.create({ data: { name: `${C} حملة`, channel: "LinkedIn", startsOn: new Date(), endsOn: new Date(), budget: 50_000, spent: 30_000 } })).id;
  const lead = (n: number, qualified: boolean) => prisma.lead.create({ data: {
    code: `L-CC${stamp}${n}`, name: `${C} عميل ${n}`, phones: [`010${n}${stamp.slice(-8)}`], area: "التجمع الخامس", type: "Rent", channel: "LinkedIn", campaignId, qualified, createdById: "e2e",
  } });
  const [leadId] = await Promise.all([lead(1, true).then((l) => l.id), lead(2, true), lead(3, false)]);
  const unitId = (await prisma.unit.create({ data: { code: `U-CC${stamp}`, type: "Rent", project: `${C} مشروع`, area: "التجمع الخامس", space: 200, condition: "Finished", pdfStatus: "confirmed" } })).id;
  dealId = (await prisma.deal.create({ data: {
    code: `D-CC${stamp}`, leadId, unitId, type: "Rent", space: 200, location: `${C} مشروع`, company: `${C} شركة`, source: "LinkedIn", status: "PENDING_REVIEW",
    commissionOwner: 40_000, commissionClient: 60_000, closedAt: new Date(), createdById: "e2e",
    participants: { create: [{ employeeId: buyer.id, side: "BUYER" }] },
  } })).id;
  bankId = (await fresh(ashraf, C, "112", "بنك")).id;
  revenueId = (await fresh(ashraf, C, "41", "عمولات")).id;
});

after(async () => {
  const entries = (await prisma.journalEntry.findMany({ where: { source: "deal", sourceId: dealId }, select: { id: true } })).map((e) => e.id);
  await prisma.journalEntry.deleteMany({ where: { source: "reversal", sourceId: { in: entries } } });
  await prisma.tcr.deleteMany({ where: { dealId } });
  await prisma.payment.deleteMany({ where: { dealId } });
  await cleanFinance(C, since);
  // 21107 is opened by the first external commission ever booked: only if that was this file, and nothing uses it now
  await prisma.account.deleteMany({ where: { name: EXTERNAL_COMMISSION_DUE_NAME, createdAt: { gte: since }, lines: { none: {} } } });
  if (!hadOpsPct) await prisma.setting.deleteMany({ where: { key: "opsCommissionPct" } }); // no row = the default 5
  await prisma.auditLog.deleteMany({ where: { entityId: dealId } });
  await prisma.deal.deleteMany({ where: { id: dealId } });
  await prisma.unit.deleteMany({ where: { code: `U-CC${stamp}` } });
  await prisma.lead.deleteMany({ where: { campaignId } });
  await prisma.campaign.deleteMany({ where: { id: campaignId } });
  await prisma.notification.deleteMany({ where: { userId: { in: [buyer.userId, tl.userId] } } });
  await prisma.employee.deleteMany({ where: { id: buyer.id } });
  await prisma.employee.deleteMany({ where: { id: tl.id } });
  await prisma.user.deleteMany({ where: { id: { in: [buyer.userId, tl.userId] } } });
  await prisma.$disconnect();
});

const report = (cookie: string) => call(`/finance/cost-center?campaignId=${campaignId}`, { cookie });
const entry = () => prisma.journalEntry.findFirst({ where: { source: "deal-collection", sourceId: paymentId }, include: { lines: { include: { account: true } } } });

test("9.6: the operations and external rates are the Super Admin's settings (5% · 0 until the client confirms)", async () => {
  assert.equal((await call("/settings/opsCommissionPct", { method: "PUT", cookie: ashraf, body: { value: 5 } })).status, 403);
  assert.equal((await call("/settings/externalCommissionPct", { method: "PUT", cookie: nancy, body: { value: 0 } })).status, 403);
  assert.equal((await call("/settings/opsCommissionPct", { method: "PUT", cookie: admin, body: { value: 101 } })).status, 400);
  const r = await call("/settings/opsCommissionPct", { method: "PUT", cookie: admin, body: { value: 5 } }); // the default, so other files see no change
  assert.ok(r.status < 300, JSON.stringify(r.body));
  const s = (await call("/settings", { cookie: ashraf })).body; // the accountant: «finance: view» reads the rates (cost center)
  assert.equal(s.opsCommissionPct, 5);
  assert.equal(s.externalCommissionPct, 0);
  // review S3: a salesperson doesn't
  const sales = (await call("/settings", { cookie: mohsen })).body;
  assert.ok(!("opsCommissionPct" in sales) && !("externalCommissionPct" in sales) && !("officeManagerPct" in sales));
  // client 2/12: Nancy's 0.5% is the Super Admin's; the «فلوس لله» list is finance's
  assert.equal(s.officeManagerPct, 0.5);
  assert.equal((await call("/settings/officeManagerPct", { method: "PUT", cookie: ashraf, body: { value: 0.5 } })).status, 403);
  assert.equal((await call("/settings/charityPcts", { method: "PUT", cookie: mohsen, body: { value: [3, 3.5] } })).status, 403);
  const c = await call("/settings/charityPcts", { method: "PUT", cookie: ashraf, body: { value: [3, 3.5] } }); // the default
  assert.ok(c.status < 300, JSON.stringify(c.body));
  const form = (await call("/deals/collect-form", { cookie: ashraf })).body;
  assert.deepEqual([form.charityPcts, form.officeManagerPct], [[3, 3.5], 0.5]);
});

test("client 2/12: the client's example — 1,000,000 with every deduction posts one balanced entry, each part on its account", async () => {
  assert.equal((await call(`/deals/${dealId}/review`, { method: "POST", cookie: nancy, body: { decision: "approve" } })).status, 200);
  const body = { side: "client", toId: bankId, amount: "1000000", revenueId, vat: "100000", incomeTax: "50000", externalCommission: "50000", charityPct: 3, tlPct: 6, more: false };
  assert.equal((await call(`/deals/${dealId}/collections`, { method: "POST", cookie: ashraf, body: { ...body, externalCommission: "850001" } })).status, 400); // more off it than came in
  assert.equal((await call(`/deals/${dealId}/collections`, { method: "POST", cookie: ashraf, body: { ...body, charityPct: 7 } })).status, 400); // not on the list
  const r = await call(`/deals/${dealId}/collections`, { method: "POST", cookie: ashraf, body });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.net, "800000.00");
  assert.equal(r.body.status, "Fully Collected"); // nothing from the owner yet, but Ahmed answered «فاضل فلوس؟ لأ»
  const p = await prisma.payment.findFirstOrThrow({ where: { dealId } });
  paymentId = p.id;
  assert.deepEqual([p.net, p.vat, p.incomeTax, p.externalCommission, p.officeManager, p.tl, p.charity, p.opsCommission].map((x) => x!.toFixed(2)),
    ["800000.00", "100000.00", "50000.00", "50000.00", "4000.00", "32000.00", "24000.00", "0.00"]); // client 14/12: no operations % any more
  const e = (await entry())!;
  const on = (pick: (l: (typeof e.lines)[number]) => boolean) => e.lines.filter(pick).reduce((t, l) => t + cents(l.credit.toFixed(2)) - cents(l.debit.toFixed(2)), 0);
  const code = (c: string) => on((l) => l.account.code === c);
  assert.equal(on((l) => l.accountId === revenueId), cents("850000")); // the commission revenue: what came in less the taxes
  assert.equal(code("4203"), cents("150000")); // مكاسب ضرائب
  assert.equal(code("5304"), -cents("50000")); // عمولات خارجية
  assert.equal(on((l) => l.account.name === EXTERNAL_COMMISSION_DUE_NAME), cents("50000"));
  assert.equal(code("5318"), -cents("4000")); // Nancy 0.5% of the NET
  const nancyEmp = await prisma.employee.findFirstOrThrow({ where: { user: { email: "nancy.eslam@places-egy.com" } } });
  assert.equal(on((l) => l.account.partyType === "sales" && l.account.partyId === nancyEmp.id), cents("4000"));
  assert.equal(code("5305"), -cents("32000")); // the TL: their team's tier, 4% (client 14/12)
  assert.equal(on((l) => l.account.partyType === "sales" && l.account.partyId === tl.id), cents("32000"));
  assert.equal(code("11105"), -cents("24000")); // charity 3% into «حساب لله»
  assert.equal(on((l) => l.accountId === bankId), cents("24000")); // … out of the bank it came into
  assert.equal(code("5303"), 0); // client 14/12: the operations get a fixed quarterly bonus, not 5% of the NET
  assert.equal(e.lines.reduce((t, l) => t + cents(l.debit.toFixed(2)) - cents(l.credit.toFixed(2)), 0), 0); // balanced
  assert.equal(await balance(ashraf, bankId), cents("976000"));
  // the Buyer's share is on the 800,000: half of it at 30%
  const due = await prisma.account.findUniqueOrThrow({ where: { partyType_partyId: { partyType: "sales", partyId: buyer.id } } });
  assert.equal(await balance(ashraf, due.id), cents("120000"));
  const a = await prisma.auditLog.findFirstOrThrow({ where: { entityId: dealId, action: "collect" } });
  assert.equal((a.after as { tl: string }).tl, "32000.00");
});

test("9.10: the Cost Center — finance sees it, sales doesn't; the campaign's 30,000 over 2 Qualified leads = 15,000 on the deal", async () => {
  assert.equal((await report(mohsen)).status, 403);
  const r = await report(ashraf);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.rows.length, 1);
  const row = r.body.rows[0];
  assert.equal(row.code, `D-CC${stamp}`);
  assert.equal(row.channel, "LinkedIn");
  assert.equal(row.campaign, `${C} حملة`);
  assert.equal(cents(row.revenue), cents("850000"));
  assert.equal(cents(row.marketing), cents("15000"));
  assert.equal(cents(row.commission), cents("206000")); // 120,000 + external 50,000 + Nancy 4,000 + TL 32,000 (no operations %, client 14/12)
  assert.equal(cents(row.net), cents("629000")); // 850,000 − 15,000 − 206,000
  assert.deepEqual(r.body.byChannel, [{ channel: "LinkedIn", revenue: "850000.00", marketing: "15000.00" }]);
  assert.equal((await call(`/finance/cost-center?campaignId=${campaignId}&area=${encodeURIComponent("المعادي")}`, { cookie: ashraf })).body.rows.length, 0);
  assert.equal((await call(`/finance/cost-center?campaignId=${campaignId}&salesId=${buyer.id}`, { cookie: ashraf })).body.rows.length, 1);
});

test("9.6: cancelling the deal reverses the collection's entry and takes it off the Cost Center", async () => {
  const r = await call(`/deals/${dealId}/cancel`, { method: "POST", cookie: nancy, body: { reason: `${C} إلغاء` } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(await prisma.journalEntry.count({ where: { source: "reversal", sourceId: (await entry())!.id } }), 1);
  assert.equal((await report(ashraf)).body.rows.length, 0);
});
