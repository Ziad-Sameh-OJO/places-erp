/**
 * client 2/12 «الـ TCRs» (finance) against the real API and database: every TCR issued with its filters, totals and
 * Excel. Mohsen closes a deal with Ahmed Younes on the Buyer side; Nancy approves; Ahmed Ashraf (accountant) collects,
 * which makes a TCR for each; Mohsen signs his. Asserts on this test's own deal only (the DB is shared).
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { localDate } from "@places/domain";
import { API, call, session } from "./helpers.ts";
import { cleanFinance, fresh } from "./finance-helpers.ts";

const stamp = String(Date.now());
const C = `E2E-TCRR ${stamp}`;
const since = new Date();
let mohsen: string, nancy: string, ashraf: string;
let dealId: string, dealCode: string, mohsenId: string, eidId: string;

before(async () => {
  [mohsen, nancy, ashraf] = await Promise.all(["mohamed.mohsen@places-egy.com", "nancy.eslam@places-egy.com", "ahmed.ashraf@places-egy.com"].map((e) => session(e)));
  const emp = (email: string) => prisma.employee.findFirstOrThrow({ where: { user: { email } } });
  [mohsenId, eidId] = (await Promise.all([emp("mohamed.mohsen@places-egy.com"), emp("ahmed.younis@places-egy.com")])).map((e) => e.id) as [string, string];
  const ali = await emp("ahmed.ali@places-egy.com");
  const leadId = (await prisma.lead.create({ data: {
    code: `L-R${stamp}`, name: `${C} عميل`, phones: [`0106${stamp.slice(-8)}`], area: "التجمع الخامس", type: "Rent", channel: "Facebook",
    assignedToId: mohsenId, assignedAt: new Date(), createdById: "e2e", stage: "NEAR_TO_CLOSE", qualified: true, createdAt: new Date(Date.now() - 3 * 24 * 3_600_000),
  } })).id;
  const unitId = (await prisma.unit.create({ data: { code: `U-R${stamp}`, type: "Rent", project: `${C} مشروع`, area: "التجمع الخامس", space: 300, condition: "Finished", pdfStatus: "confirmed", agentId: ali.id } })).id;
  const r = await call("/deals", { method: "POST", cookie: mohsen, body: { leadId, unitId, space: 300, type: "Rent", commissionOwner: "50000", commissionClient: "50000", withMe: [eidId] } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  dealId = r.body.id;
  dealCode = r.body.code;
  assert.equal((await call(`/deals/${dealId}/review`, { method: "POST", cookie: nancy, body: { decision: "approve" } })).status, 200);
  await prisma.deal.update({ where: { id: dealId }, data: { closedAt: new Date("2026-11-01T10:00:00Z") } });
  const bankId = (await fresh(ashraf, C, "112", "بنك")).id;
  const revenueId = (await fresh(ashraf, C, "41", "عمولات")).id;
  const c = await call(`/deals/${dealId}/collections`, { method: "POST", cookie: ashraf, body: { side: "client", toId: bankId, amount: "30000", revenueId, date: "2026-11-02", vat: "3000", more: true, rest: "70000", restDueOn: "2026-12-20" } });
  assert.equal(c.status, 201, JSON.stringify(c.body));
  const mine = (await call(`/deals/${dealId}`, { cookie: mohsen })).body.tcrs[0];
  assert.equal((await call(`/deals/${dealId}/tcrs/${mine.id}/sign`, { method: "POST", cookie: mohsen })).status, 200);
});

after(async () => {
  const tcrs = (await prisma.tcr.findMany({ where: { dealId }, select: { id: true } })).map((t) => t.id);
  await prisma.auditLog.deleteMany({ where: { entityId: { in: tcrs } } });
  await prisma.tcr.deleteMany({ where: { dealId } });
  await prisma.payment.deleteMany({ where: { dealId } });
  const entries = (await prisma.journalEntry.findMany({ where: { sourceId: dealId }, select: { id: true } })).map((e) => e.id);
  await prisma.auditLog.deleteMany({ where: { entityId: { in: entries } } });
  await prisma.journalEntry.deleteMany({ where: { id: { in: entries } } });
  await cleanFinance(C, since);
  await prisma.auditLog.deleteMany({ where: { entityId: dealId } });
  await prisma.deal.deleteMany({ where: { id: dealId } });
  const files = (await prisma.lead.findMany({ where: { code: `L-R${stamp}`, clientId: { not: null } }, select: { clientId: true } })).map((l) => l.clientId!);
  await prisma.lead.deleteMany({ where: { code: `L-R${stamp}` } });
  await prisma.auditLog.deleteMany({ where: { entity: "Client", entityId: { in: files } } });
  await prisma.client.deleteMany({ where: { id: { in: files }, leads: { none: {} }, units: { none: {} } } });
  await prisma.unit.deleteMany({ where: { code: `U-R${stamp}` } });
  await prisma.$disconnect();
});

const report = (cookie: string, q: Record<string, string> = {}) => call(`/finance/tcrs?${new URLSearchParams({ q: dealCode, ...q })}`, { cookie });
const codes = async (q: Record<string, string> = {}) => {
  const r = await report(ashraf, q);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.items.map((x: { people: Array<{ id: string }> }) => x.people.map((p) => p.id).join()).sort();
};

test("client 2/12 «الـ TCRs»: the accountant sees each TCR with its collection, share, commission, signature and payout", async () => {
  const r = await report(ashraf);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.items.length, 2);
  const m = r.body.items.find((x: { people: Array<{ id: string }> }) => x.people[0]!.id === mohsenId);
  assert.equal(m.deal, dealCode);
  assert.equal(m.amount, "30000.00");
  assert.equal(m.share, "6750.00"); // NET 27,000 → Buyer half 13,500 → 6,750 each
  assert.equal(m.paid, "0.00");
  assert.equal(m.remaining, m.commission);
  assert.equal(m.state, "none");
  assert.ok(m.people[0].signedAt);
  assert.match(m.code, /^T\d+$/);
  // the collection counts once though it has two TCRs
  assert.equal(r.body.totals.count, 2);
  assert.equal(r.body.totals.amount, "30000.00");
  assert.equal(Number(r.body.totals.commission), r.body.items.reduce((s: number, x: { commission: string }) => s + Number(x.commission), 0));
  assert.deepEqual(r.body.bySales.map((s: { id: string; count: number }) => [s.id, s.count]).sort(), [[mohsenId, 1], [eidId, 1]].sort());
});

test("client 2/12 «الـ TCRs»: salesperson, signature, payout and day filters", async () => {
  assert.deepEqual(await codes({ salesId: mohsenId }), [mohsenId]);
  assert.deepEqual(await codes({ signed: "all" }), [mohsenId]);
  assert.deepEqual(await codes({ signed: "waiting" }), [eidId]);
  assert.equal((await codes({ paid: "none" })).length, 2);
  assert.deepEqual(await codes({ paid: "paid" }), []);
  const today = localDate(new Date());
  assert.equal((await codes({ from: today, to: today })).length, 2);
  assert.deepEqual(await codes({ to: "2026-01-01" }), []);
});

test("client 2/12 «الـ TCRs»: sales can't read it; Excel for whoever may export, 403 for a view-only role", async () => {
  assert.equal((await report(mohsen)).status, 403);
  assert.equal((await report(nancy)).status, 200); // approver: finance view only
  const x = (cookie: string) => fetch(`${API}/finance/tcrs/export?${new URLSearchParams({ q: dealCode })}`, { headers: { cookie } });
  const ok = await x(ashraf);
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get("content-type") ?? "", /spreadsheetml/);
  assert.ok((await ok.arrayBuffer()).byteLength > 0);
  const no = await x(nancy);
  await no.arrayBuffer();
  assert.equal(no.status, 403);
});

test("9.6: once the deal is cancelled its TCRs stay listed, but nothing on them is owed — in the rows, the totals and per salesperson", async () => {
  const cancel = (cookie: string) => call(`/deals/${dealId}/cancel`, { method: "POST", cookie, body: { reason: "العميل رجع في كلامه" } });
  assert.equal((await cancel(ashraf)).status, 403); // the accountant doesn't cancel deals
  const before = (await report(ashraf)).body.items.map((x: { commission: string }) => x.commission);
  const c = await cancel(nancy);
  assert.equal(c.status, 200, JSON.stringify(c.body));
  const r = await report(ashraf);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.items.length, 2);
  assert.deepEqual(r.body.items.map((x: { remaining: string }) => x.remaining), ["0.00", "0.00"]);
  assert.deepEqual(r.body.items.map((x: { commission: string }) => x.commission), before); // what the TCR said stays
  assert.equal(r.body.totals.remaining, "0.00");
  assert.deepEqual(r.body.bySales.map((s: { remaining: string }) => s.remaining), ["0.00", "0.00"]);
});
