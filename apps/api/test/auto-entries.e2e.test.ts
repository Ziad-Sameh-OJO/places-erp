/**
 * «القيود الأوتوماتيك» (client 2/12, Ahmed Ashraf: «أي قيد بيتعمل أوتوماتيك تجيبلي نوتيفيكيشن بيه … ما يتعملش لوحده
 * وأتفاجئ بيه») against the real API and database: a deal's first collection posts its entries and the accountant gets
 * ONE notification listing them with why; a manual entry he types tells nobody; «القيود الأوتوماتيك» lists them and
 * «اتراجع» is ticked and audited; a salesperson gets 403.
 * Mohsen (sales) closes the deal; Nancy (Office Manager) approves; Ahmed Ashraf (accountant) collects.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { call, session } from "./helpers.ts";
import { cleanFinance, fresh, runPrefix } from "./finance-helpers.ts";

const stamp = String(Date.now());
const C = runPrefix("auto");
const since = new Date();
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
let mohsen: string, nancy: string, ashraf: string, ashrafUser: string;
let dealId: string, dealCode: string, bankId: string, revenueId: string, expenseId: string, manualId: string;

before(async () => {
  [mohsen, nancy, ashraf] = await Promise.all(["mohamed.mohsen@places-egy.com", "nancy.eslam@places-egy.com", "ahmed.ashraf@places-egy.com"].map((e) => session(e)));
  ashrafUser = (await prisma.user.findUniqueOrThrow({ where: { email: "ahmed.ashraf@places-egy.com" } })).id;
  const m = await prisma.employee.findFirstOrThrow({ where: { user: { email: "mohamed.mohsen@places-egy.com" } } });
  const ali = await prisma.employee.findFirstOrThrow({ where: { user: { email: "ahmed.ali@places-egy.com" } } });
  const leadId = (await prisma.lead.create({ data: {
    code: `L-A${stamp}`, name: `${C} عميل`, phones: [`0105${stamp.slice(-8)}`], area: "التجمع الخامس", type: "Rent", channel: "Facebook",
    assignedToId: m.id, assignedAt: new Date(), createdById: "e2e", stage: "NEAR_TO_CLOSE", qualified: true, createdAt: new Date(Date.now() - 3 * 24 * 3_600_000),
  } })).id;
  const unitId = (await prisma.unit.create({ data: { code: `U-A${stamp}`, type: "Rent", project: `${C} مشروع`, area: "التجمع الخامس", space: 300, condition: "Finished", pdfStatus: "confirmed", agentId: ali.id } })).id;
  const r = await call("/deals", { method: "POST", cookie: mohsen, body: { leadId, unitId, space: 300, type: "Rent", commissionOwner: "50000", commissionClient: "50000", withMe: [] } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  dealId = r.body.id;
  dealCode = r.body.code;
  assert.equal((await call(`/deals/${dealId}/review`, { method: "POST", cookie: nancy, body: { decision: "approve" } })).status, 200);
  bankId = (await fresh(ashraf, C, "112", "بنك")).id;
  revenueId = (await fresh(ashraf, C, "41", "عمولات")).id;
  expenseId = (await fresh(ashraf, C, "52", "بوفيه")).id;
});

after(async () => {
  const tcrs = (await prisma.tcr.findMany({ where: { dealId }, select: { id: true } })).map((t) => t.id);
  await prisma.auditLog.deleteMany({ where: { entityId: { in: tcrs } } });
  await prisma.tcr.deleteMany({ where: { dealId } });
  await prisma.payment.deleteMany({ where: { dealId } });
  const m = await prisma.employee.findFirstOrThrow({ where: { user: { email: "mohamed.mohsen@places-egy.com" } } });
  const tl = m.teamLeaderId ?? "-";
  const posted = (await prisma.journalEntry.findMany({ where: { OR: [{ sourceId: dealId }, { source: "tl-commission", sourceId: { startsWith: `${tl}:` }, createdAt: { gte: since } }] }, select: { id: true } })).map((e) => e.id);
  await prisma.auditLog.deleteMany({ where: { entityId: { in: posted } } });
  await prisma.journalEntry.deleteMany({ where: { id: { in: posted } } });
  const sales = (await prisma.account.findMany({ where: { partyType: "sales", partyId: { in: [m.id, tl] }, createdAt: { gte: since } }, select: { id: true } })).map((a) => a.id);
  await prisma.auditLog.deleteMany({ where: { entityId: { in: sales } } });
  // client 14/12: every collection pays its TL now, so files running together share the TL's account — leave it to the last one
  await prisma.account.deleteMany({ where: { id: { in: sales }, lines: { none: {} } } });
  await cleanFinance(C, since);
  await prisma.notification.deleteMany({ where: { event: "finance.auto_entry", text: { contains: `${dealCode} ` }, createdAt: { gte: since } } });
  await prisma.auditLog.deleteMany({ where: { entityId: dealId } });
  await prisma.deal.deleteMany({ where: { id: dealId } });
  const files = (await prisma.lead.findMany({ where: { code: `L-A${stamp}`, clientId: { not: null } }, select: { clientId: true } })).map((l) => l.clientId!);
  await prisma.lead.deleteMany({ where: { code: `L-A${stamp}` } });
  await prisma.auditLog.deleteMany({ where: { entity: "Client", entityId: { in: files } } });
  await prisma.client.deleteMany({ where: { id: { in: files }, leads: { none: {} }, units: { none: {} } } });
  await prisma.unit.deleteMany({ where: { code: `U-A${stamp}` } });
  await prisma.$disconnect();
});

/** The accountant's «قيد اتعمل أوتوماتيك» notifications that mention `what` — sent after the response, so waited for. */
async function told(what: string, atLeast = 1, from = since) {
  const where = { userId: ashrafUser, event: "finance.auto_entry", text: { contains: what }, createdAt: { gte: from } };
  for (let i = 0; i < 50 && (await prisma.notification.count({ where })) < atLeast; i++) await new Promise((r) => setTimeout(r, 100));
  return prisma.notification.findMany({ where });
}

test("client 2/12: a deal's first collection → ONE notification to the accountant listing every automatic entry, with why, not the voucher he saved", async () => {
  const r = await call(`/deals/${dealId}/collections`, { method: "POST", cookie: ashraf, body: { side: "client", toId: bankId, amount: "30000", revenueId, more: false } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  // #671: the collection's own revenue entry is sourced on the payment, the deal's other entries on the deal
  const auto = await prisma.journalEntry.findMany({ where: { OR: [{ sourceId: dealId }, { source: "deal-collection", memo: { contains: dealCode } }] }, orderBy: { no: "asc" } });
  assert.ok(auto.length >= 1);
  const [n, ...more] = await told(`${dealCode} `);
  await new Promise((r) => setTimeout(r, 500)); // nothing else comes for the same action
  assert.equal((await told(`${dealCode} `)).length, 1, JSON.stringify(more));
  for (const e of auto) assert.ok(n!.text.includes(`JV-${e.no} `), `${n!.text} lacks JV-${e.no}`);
  assert.match(n!.text, new RegExp(`بناءً على تحصيل ${dealCode} `)); // #671: each collection books its own revenue
  assert.match(n!.text, new RegExp(today()));
  assert.match(n!.text, /ج\.م/); // each entry's total
  const voucher = await prisma.journalEntry.findFirstOrThrow({ where: { source: "voucher", memo: { contains: dealCode } }, orderBy: { no: "desc" } });
  assert.ok(!n!.text.includes(`JV-${voucher.no} `), "the receive voucher is the accountant's own");
  // one entry opens itself, several open the list (the TL commission may join the collection's own entry)
  assert.match(n!.link ?? "", n!.text.includes("؛") ? /auto=1/ : new RegExp(`entry=${auto[0]!.id}`));
});

test("client 2/12: a manual entry the accountant types tells nobody", async () => {
  const start = new Date();
  const r = await call("/finance/journal", { method: "POST", cookie: ashraf, body: { date: today(), memo: `${C} قيد يدوي`, lines: [{ accountId: expenseId, debit: "250", credit: "0" }, { accountId: bankId, debit: "0", credit: "250" }] } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  manualId = r.body.entry.id;
  await new Promise((r) => setTimeout(r, 800));
  assert.equal((await told(C, 0, start)).length, 0);
  assert.equal(r.body.entry.auto, false);
});

test("client 2/12: «القيود الأوتوماتيك» lists them with the reason, «اتراجع» is ticked (audited) and leaves «لسه ماتراجعش»; sales gets 403", async () => {
  const list = async (q: string) => {
    const r = await call(`/finance/journal?page=1&pageSize=50&auto=true&q=${encodeURIComponent(dealCode)}${q}`, { cookie: ashraf });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body.items as Array<{ id: string; no: string; auto: boolean; reason: string; by: string; reviewedBy: string | null; source: string }>;
  };
  const items = await list("&unreviewed=true");
  const revenue = items.find((e) => e.reason === "تحصيل" && e.source === "deal-collection");
  assert.ok(revenue, JSON.stringify(items));
  assert.ok(items.every((e) => e.auto && e.source !== "voucher" && e.source !== "manual"));
  assert.ok(revenue.by);
  // only the automatic ones
  assert.ok(!(await list("")).some((e) => e.id === manualId));

  assert.equal((await call(`/finance/journal?auto=true`, { cookie: mohsen })).status, 403);
  assert.equal((await call(`/finance/journal/${revenue.id}/reviewed`, { method: "PUT", cookie: mohsen, body: { reviewed: true } })).status, 403);
  assert.equal((await call(`/finance/journal/${manualId}/reviewed`, { method: "PUT", cookie: ashraf, body: { reviewed: true } })).status, 400);

  const r = await call(`/finance/journal/${revenue.id}/reviewed`, { method: "PUT", cookie: ashraf, body: { reviewed: true } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(r.body.reviewedBy);
  assert.ok(r.body.reviewedAt);
  assert.ok(!(await list("&unreviewed=true")).some((e) => e.id === revenue.id));
  assert.ok((await list("")).some((e) => e.id === revenue.id));
  assert.ok(await prisma.auditLog.findFirst({ where: { entity: "JournalEntry", entityId: revenue.id, action: "review", userId: ashrafUser } }));
  // the tick can be taken back
  assert.equal((await call(`/finance/journal/${revenue.id}/reviewed`, { method: "PUT", cookie: ashraf, body: { reviewed: false } })).body.reviewedBy, null);
});
