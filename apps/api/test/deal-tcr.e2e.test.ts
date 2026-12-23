/**
 * 5.12 · 5.13 · client 2/12 against the real API and database: every collection makes a TCR per salesperson sharing it
 * (one company sequence, the collection's date) with only his share of the NET, his % and his commission; he alone (and
 * finance) sees it, signs it once and prints it.
 * Mohsen closes it with another salesperson on the Buyer side (the unit's agent waits for Manar, so isn't on it); Nancy approves;
 * Ahmed Ashraf collects; Basant (HR) can't see deals.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { API, call, session } from "./helpers.ts";
import { cleanFinance, fresh } from "./finance-helpers.ts";

const stamp = String(Date.now());
const C = `E2E-TCR ${stamp}`;
const since = new Date();
let mohsen: string, eid: string, nancy: string, ashraf: string, hr: string;
let dealId: string, bankId: string, revenueId: string, mohsenId: string, eidId: string;
let first: { id: string; code: string }, eids: { id: string; code: string };

before(async () => {
  [mohsen, eid, nancy, ashraf, hr] = await Promise.all(["mohamed.mohsen@places-egy.com", "ahmed.younis@places-egy.com", "nancy.eslam@places-egy.com", "ahmed.ashraf@places-egy.com", "hr.manager@places-egy.com"].map((e) => session(e)));
  const emp = (email: string) => prisma.employee.findFirstOrThrow({ where: { user: { email } } });
  [mohsenId, eidId] = (await Promise.all([emp("mohamed.mohsen@places-egy.com"), emp("ahmed.younis@places-egy.com")])).map((e) => e.id) as [string, string];
  const ali = await emp("ahmed.ali@places-egy.com");
  const leadId = (await prisma.lead.create({ data: {
    code: `L-T${stamp}`, name: `${C} عميل`, phones: [`0105${stamp.slice(-8)}`], area: "التجمع الخامس", type: "Rent", channel: "Facebook",
    assignedToId: mohsenId, assignedAt: new Date(), createdById: "e2e", stage: "NEAR_TO_CLOSE", qualified: true, createdAt: new Date(Date.now() - 3 * 24 * 3_600_000),
  } })).id;
  const unitId = (await prisma.unit.create({ data: { code: `U-T${stamp}`, type: "Rent", project: `${C} مشروع`, area: "التجمع الخامس", space: 300, condition: "Finished", pdfStatus: "confirmed", agentId: ali.id } })).id;
  const r = await call("/deals", { method: "POST", cookie: mohsen, body: { leadId, unitId, space: 300, type: "Rent", commissionOwner: "50000", commissionClient: "50000", withMe: [eidId] } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  dealId = r.body.id;
  assert.equal((await call(`/deals/${dealId}/review`, { method: "POST", cookie: nancy, body: { decision: "approve" } })).status, 200);
  // closed on 1 Nov: a collection is dated from the close day on (5.3), and this one is dated 2 Nov
  await prisma.deal.update({ where: { id: dealId }, data: { closedAt: new Date("2026-11-01T10:00:00Z") } });
  bankId = (await fresh(ashraf, C, "112", "بنك")).id;
  revenueId = (await fresh(ashraf, C, "41", "عمولات")).id;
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
  const files = (await prisma.lead.findMany({ where: { code: `L-T${stamp}`, clientId: { not: null } }, select: { clientId: true } })).map((l) => l.clientId!);
  await prisma.lead.deleteMany({ where: { code: `L-T${stamp}` } });
  await prisma.auditLog.deleteMany({ where: { entity: "Client", entityId: { in: files } } });
  await prisma.client.deleteMany({ where: { id: { in: files }, leads: { none: {} }, units: { none: {} } } });
  await prisma.unit.deleteMany({ where: { code: `U-T${stamp}` } });
  await prisma.$disconnect();
});

const collect = (body: object) => call(`/deals/${dealId}/collections`, { method: "POST", cookie: ashraf, body });
const sign = (cookie: string, tcrId: string) => call(`/deals/${dealId}/tcrs/${tcrId}/sign`, { method: "POST", cookie });
const pdf = async (cookie: string, tcrId: string) => {
  const r = await fetch(`${API}/deals/${dealId}/tcrs/${tcrId}/pdf`, { headers: { cookie } });
  await r.arrayBuffer();
  return { status: r.status, type: r.headers.get("content-type") };
};

const pctOf = async (id: string) => Number((await prisma.employee.findUniqueOrThrow({ where: { id } })).commissionPct ?? 0);

test("client 2/12: a collection makes a TCR per Buyer — his share of the NET (after the VAT) and his commission, nobody else's", async () => {
  const r = await collect({ side: "client", toId: bankId, amount: "30000", revenueId, date: "2026-11-02", vat: "3000", more: true, rest: "70000", restDueOn: "2026-12-20" });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.net, "27000.00");
  assert.equal(r.body.tcrs.length, 2); // the two Buyers; the Seller waits for Manar
  r.body.tcrs.forEach((c: string) => assert.match(c, /^T\d+$/));
  // NET 27,000 → the Buyer half 13,500 → 6,750 each, at his own %
  const mine = (await call(`/deals/${dealId}`, { cookie: mohsen })).body;
  assert.equal(mine.tcrs.length, 1);
  first = mine.tcrs[0];
  assert.deepEqual({ who: mine.tcrs[0].employee.id, date: mine.tcrs[0].date, share: mine.tcrs[0].share, pct: mine.tcrs[0].pct }, { who: mohsenId, date: "2026-11-02", share: "6750.00", pct: await pctOf(mohsenId) });
  assert.equal(Number(mine.tcrs[0].commission), Math.round(6750 * (await pctOf(mohsenId))) / 100);
  assert.deepEqual(mine.tcrs[0].signatures.map((s: { id: string }) => s.id), [mohsenId]);
  assert.equal(mine.collections[0].money, null); // the taxes are finance's
  const his = (await call(`/deals/${dealId}`, { cookie: eid })).body;
  assert.deepEqual(his.tcrs.map((t: { employee: { id: string } }) => t.employee.id), [eidId]);
  eids = his.tcrs[0];
  // finance sees both, and what was taken off the collection
  const all = (await call(`/deals/${dealId}`, { cookie: ashraf })).body;
  assert.equal(all.tcrs.length, 2);
  assert.equal(all.collections[0].money.net, "27000.00");
  assert.equal(all.collections[0].money.vat, "3000.00");
  assert.equal(all.collections[0].rest, "70000.00");
  const row = (await call(`/deals?q=${encodeURIComponent(C)}`, { cookie: mohsen })).body.items[0];
  assert.equal(row.month, "2026-11");
  assert.ok(await prisma.notification.findFirst({ where: { text: { contains: `${first.code}: TCR جديدة على` } } }));
  assert.ok(await prisma.auditLog.findFirst({ where: { entityId: dealId, action: "collect", after: { path: ["net"], equals: "27000.00" } } }));
});

test("client 2/12: a salesperson can't open, print or sign another's TCR; HR can't reach any", async () => {
  assert.equal((await sign(hr, first.id)).status, 403);
  assert.equal((await sign(eid, first.id)).status, 404); // Mohsen's: not his to see
  assert.equal((await pdf(eid, first.id)).status, 404);
  assert.equal((await sign(ashraf, first.id)).status, 400); // finance sees it, but isn't on it
  const r = await sign(mohsen, first.id);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(r.body.tcrs[0].signatures[0].signedAt);
  assert.equal((await sign(mohsen, first.id)).status, 400); // already signed
  assert.equal((await sign(eid, eids.id)).status, 200);
  assert.equal(await prisma.auditLog.count({ where: { module: "deals", entity: "Tcr", entityId: { in: [first.id, eids.id] }, action: "sign" } }), 2);
});

test("5.12: more collected later = new TCRs on the same deal, later in the sequence, to sign again", async () => {
  // not all of it: fully collected posts commissions on the salespeople's shared accounts (5.3's test covers that)
  const r = await collect({ side: "owner", toId: bankId, amount: "20000", revenueId, more: true, rest: "50000", restDueOn: "2099-12-20" });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.ok(r.body.tcrs.every((c: string) => Number(c.slice(1)) > Number(first.code.slice(1))));
  const d = (await call(`/deals/${dealId}`, { cookie: mohsen })).body;
  assert.equal(d.tcrs.length, 2);
  assert.equal(d.tcrs[1].share, "5000.00"); // NET 20,000 → 10,000 Buyer half → 5,000 each
  assert.equal(d.tcrs[1].signatures[0].signedAt, null);
  assert.equal(d.month, "2026-11"); // still the first collection's month
});

test("5.13: his TCR prints as a PDF for him and finance; HR gets 403; an unknown TCR is 404", async () => {
  const p = await pdf(mohsen, first.id);
  assert.equal(p.status, 200);
  assert.equal(p.type, "application/pdf");
  assert.equal((await pdf(ashraf, first.id)).status, 200);
  assert.equal((await pdf(hr, first.id)).status, 403);
  assert.equal((await pdf(mohsen, "nope")).status, 404);
});
