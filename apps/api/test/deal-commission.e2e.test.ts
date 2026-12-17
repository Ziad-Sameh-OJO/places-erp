/**
 * 5.4 · 5.8 against the real API and database, on a team of our own (a TL, a Buyer at a 30% scheme, a Seller at 20%,
 * targets 1,000,000 each): the client's example of 100,000 collected → the Buyer's half is 50,000 (commission 15,000);
 * the Seller (the unit's agent) waits for Manar; approved after full collection, their 10,000 is posted then.
 * client 2/12: the TL's balance under 21103 = the TL's % on each collection × its NET; client 14/12: that % isn't picked
 * any more — it's the tier the team reached of its yearly target so far, and 31/12 settles the year at the final tier.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { localDate } from "@places/domain";
import { call, mark, session } from "./helpers.ts";
import { balance, cents, cleanFinance, fresh } from "./finance-helpers.ts";

const stamp = String(Date.now());
const C = `E2E-COM ${stamp}`;
mark(stamp); // «D-M… اتحصّلت بالكامل» to finance
const since = new Date();
let mohsen: string, nancy: string, ashraf: string, manar: string, admin: string;
let dealId: string, bankId: string, revenueId: string;
const people: Record<"tl" | "buyer" | "seller", { userId: string; id: string }> = {} as never;

async function person(key: "tl" | "buyer" | "seller", pct: number) {
  const u = await prisma.user.create({
    data: {
      // not @places.test: access.e2e removes those people at its end, while this file may still be running
      email: `e2e-com-${key}-${stamp}@commission.test`, status: "ACTIVE",
      ...(key === "tl" ? {} : { roles: { create: { primary: true, role: { connect: { key: "sales" } } } } }),
      employee: { create: { name: `${C} ${key}`, jobTitle: "Sales", department: "Sales", salary: 0, target: 1_000_000, commissionPct: pct, ...(key === "tl" ? {} : { teamLeaderId: people.tl.id }) } },
    },
    include: { employee: true },
  });
  people[key] = { userId: u.id, id: u.employee!.id };
}

before(async () => {
  [mohsen, nancy, ashraf, manar, admin] = await Promise.all(["mohamed.mohsen@places-egy.com", "nancy.eslam@places-egy.com", "ahmed.ashraf@places-egy.com", "manarahmed@places-egy.com", "ahmed.eslam@places-egy.com"].map((e) => session(e)));
  await person("tl", 0);
  await person("buyer", 30);
  await person("seller", 20);
  const unitId = (await prisma.unit.create({ data: { code: `U-M${stamp}`, type: "Rent", project: `${C} مشروع`, area: "التجمع الخامس", space: 200, condition: "Finished", pdfStatus: "confirmed", agentId: people.seller.id } })).id;
  dealId = (await prisma.deal.create({ data: {
    code: `D-M${stamp}`, unitId, type: "Rent", space: 200, location: `${C} مشروع`, company: `${C} شركة`, source: "Facebook", status: "APPROVED",
    commissionOwner: 40_000, commissionClient: 60_000, closedAt: new Date(), createdById: "e2e",
    participants: { create: [{ employeeId: people.buyer.id, side: "BUYER" }, { employeeId: people.seller.id, side: "SELLER", approved: false }] },
  } })).id;
  bankId = (await fresh(ashraf, C, "112", "بنك")).id;
  revenueId = (await fresh(ashraf, C, "41", "عمولات")).id;
});

after(async () => {
  await prisma.tcr.deleteMany({ where: { dealId } }); // each collection's TCR (5.12)
  await prisma.payment.deleteMany({ where: { dealId } });
  await prisma.journalEntry.deleteMany({ where: { source: "tl-commission", sourceId: { startsWith: `${people.tl.id}:` } } });
  await cleanFinance(C, since); // the client's, the bank, and everyone's 21103 account (named with the prefix) with their entries
  await prisma.auditLog.deleteMany({ where: { entityId: dealId } });
  await prisma.deal.deleteMany({ where: { id: dealId } });
  await prisma.unit.deleteMany({ where: { code: `U-M${stamp}` } });
  const users = Object.values(people).map((p) => p.userId);
  await prisma.notification.deleteMany({ where: { userId: { in: users } } });
  await prisma.salesTarget.deleteMany({ where: { employeeId: { in: [people.buyer.id, people.seller.id] } } });
  await prisma.auditLog.deleteMany({ where: { entity: "SalesTarget", entityId: { in: [people.buyer.id, people.seller.id].map((id) => `${id}:${new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" }).slice(0, 7)}`) } } });
  await prisma.employee.deleteMany({ where: { id: { in: [people.buyer.id, people.seller.id] } } });
  await prisma.employee.deleteMany({ where: { id: people.tl.id } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await prisma.$disconnect();
});

const collect = (body: object) => call(`/deals/${dealId}/collections`, { method: "POST", cookie: ashraf, body });
const approveSeller = (cookie: string) => call(`/deals/${dealId}/seller`, { method: "POST", cookie });
const dueOf = async (id: string) => {
  const acc = await prisma.account.findUnique({ where: { partyType_partyId: { partyType: "sales", partyId: id } } });
  return acc ? balance(ashraf, acc.id) : 0;
};

test("5.8: the TL tiers are the Super Admin's setting; they must run from the lowest up and end with «وأكتر»", async () => {
  const tiers = [{ below: 70, percent: 4 }, { below: null, percent: 6 }];
  assert.equal((await call("/settings/tlTiers", { method: "PUT", cookie: mohsen, body: { value: tiers } })).status, 403);
  assert.equal((await call("/settings/tlTiers", { method: "PUT", cookie: nancy, body: { value: tiers } })).status, 403);
  assert.equal((await call("/settings/tlTiers", { method: "PUT", cookie: admin, body: { value: [{ below: 70, percent: 4 }, { below: 50, percent: 6 }] } })).status, 400);
  const r = await call("/settings/tlTiers", { method: "PUT", cookie: admin, body: { value: tiers } }); // the seeded value, so other files see no change
  assert.ok(r.status < 300, JSON.stringify(r.body));
  assert.deepEqual((await call("/settings", { cookie: admin })).body.tlTiers, tiers);
  // review S3: the commission rules stay with the settings screen and finance; a salesperson's read has the lists only
  const sales = (await call("/settings", { cookie: mohsen })).body;
  assert.ok(sales.areas && !("tlTiers" in sales) && !("procurementBigApprovers" in sales));
});

test("5.4: only Manar («inventory: approve») approves the Seller", async () => {
  assert.equal((await approveSeller(mohsen)).status, 403);
  assert.equal((await approveSeller(nancy)).status, 403);
  assert.equal((await approveSeller(ashraf)).status, 403);
});

test("client 14/12: the TL's % is the tier the team reached this year (this collection in), and 31/12 settles the rest", async () => {
  // the team is far from its yearly target: the lowest tier (4%)
  const tiers = await call(`/deals/${dealId}/tl-tiers`, { cookie: ashraf });
  assert.equal(tiers.status, 200, JSON.stringify(tiers.body));
  assert.deepEqual(tiers.body.tls.map((x: { name: string; pct: number }) => [x.name, x.pct]), [[`${C} tl`, 4]]);
  assert.equal((await call(`/deals/${dealId}/tl-tiers`, { cookie: mohsen })).status, 403);
  const r = await collect({ side: "client", toId: bankId, amount: "60000", revenueId, tlPct: 10, more: true, rest: "40000", restDueOn: localDate(new Date()) }); // a typed % is ignored
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(await dueOf(people.tl.id), cents("2400")); // 4% × 60,000
  assert.equal(await dueOf(people.buyer.id), 0); // sales commission waits for full collection
  // the tiers made so the next collection lifts the team over the first one: it's paid at 8%
  const was = (await call("/settings", { cookie: admin })).body.tlTiers;
  const reached = (await call(`/deals/${dealId}/tl-tiers`, { cookie: ashraf })).body.tls[0].achievedPercent as number;
  assert.ok(reached > 0);
  assert.equal((await call("/settings/tlTiers", { method: "PUT", cookie: admin, body: { value: [{ below: reached + 0.05, percent: 4 }, { below: null, percent: 8 }] } })).status < 300, true);
  try {
    const full = await collect({ side: "owner", toId: bankId, amount: "40000", revenueId });
    assert.equal(full.body.status, "Fully Collected");
    assert.equal(await dueOf(people.buyer.id), cents("15000")); // 30% × 50,000
    assert.equal(await dueOf(people.seller.id), 0); // still waiting for Manar
    assert.equal(await dueOf(people.tl.id), cents("5600")); // + 8% × 40,000
    const cuts = await prisma.tlCut.findMany({ where: { payment: { dealId } }, orderBy: { createdAt: "asc" } });
    assert.deepEqual(cuts.map((c) => [c.tlId, c.base.toFixed(2), Number(c.pct), c.amount.toFixed(2)]), [[people.tl.id, "60000.00", 4, "2400.00"], [people.tl.id, "40000.00", 8, "3200.00"]]);
    // the year: 100,000 at the final 8% = 8,000; 5,600 already got → 2,400 still owed (shown from 31/12)
    const y = await call("/deals/tl-year", { cookie: ashraf });
    assert.equal(y.status, 200, JSON.stringify(y.body));
    assert.equal(y.body.ready, localDate(new Date()).slice(5) === "12-31");
    const row = y.body.rows.find((x: { tlId: string }) => x.tlId === people.tl.id);
    assert.deepEqual([row.pct, row.base, row.paid, row.owed, row.due], [8, "100000.00", "5600.00", "8000.00", "2400.00"]);
    assert.equal((await call("/deals/tl-year", { cookie: mohsen })).status, 403);
  } finally {
    await call("/settings/tlTiers", { method: "PUT", cookie: admin, body: { value: was } });
  }
});

test("5.4: the Seller approved after full collection gets their commission then; the TL's stays what was worked out", async () => {
  const r = await approveSeller(manar);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.sellers[0].approved, true);
  assert.equal(await dueOf(people.seller.id), cents("10000")); // 20% × 50,000
  assert.equal(await dueOf(people.buyer.id), cents("15000")); // unchanged
  assert.equal(await dueOf(people.tl.id), cents("5600"));
  assert.ok(await prisma.auditLog.findFirst({ where: { module: "deals", entityId: dealId, action: "approve-seller" } }));
  assert.ok(await prisma.notification.findFirst({ where: { userId: people.seller.userId, text: { contains: `D-M${stamp}` } } }));
  assert.equal((await approveSeller(manar)).status, 400); // nothing waiting any more
});

test("review Q1: his commission due keeps the % it was posted with, whatever his scheme is changed to later", async () => {
  await prisma.employee.update({ where: { id: people.buyer.id }, data: { commissionPct: 50 } });
  try {
    const r = await call(`/finance/commissions/${people.buyer.id}`, { cookie: ashraf });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const row = r.body.deals.find((d: { dealId: string }) => d.dealId === dealId);
    assert.equal(row.due, "15000.00"); // 30% × 50,000, like the entry — not 50%
    assert.equal(row.shares[0].schemePercent, 30);
    assert.equal(r.body.tlDue, "0.00");
  } finally {
    await prisma.employee.update({ where: { id: people.buyer.id }, data: { commissionPct: 30 } });
  }
});

test("client 2/12: a changed target doesn't move the TL's commission any more, and the «ملاحظة» is a comment only", async () => {
  const month = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" }).slice(0, 7);
  for (const p of [people.buyer, people.seller]) {
    const r = await call("/reports/targets", { method: "PUT", cookie: admin, body: { employeeId: p.id, month, value: "50000", deals: 1, visits: 1 } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  }
  assert.equal(await dueOf(people.tl.id), cents("5600"));
  const n = await call(`/deals/${dealId}/note`, { method: "PUT", cookie: ashraf, body: { note: `${C} حالة خاصة`, targetBase: "20000" } });
  assert.equal(n.status, 200, JSON.stringify(n.body));
  assert.equal(n.body.note, `${C} حالة خاصة`);
  assert.equal(n.body.targetBase, null); // «التارجت يتحسب بمبلغ» is gone
  assert.equal(await dueOf(people.tl.id), cents("5600"));
});

test("9.6 · client 2/12: cancelling the deal books the TL's share back too", async () => {
  const r = await call(`/deals/${dealId}/cancel`, { method: "POST", cookie: nancy, body: { reason: `${C} إلغاء` } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(await dueOf(people.tl.id), 0);
  assert.equal(await dueOf(people.buyer.id), 0);
  assert.equal(await dueOf(people.seller.id), 0);
});
