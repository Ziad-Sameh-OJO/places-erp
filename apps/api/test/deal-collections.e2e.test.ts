/**
 * 5.3 · 9.12 (the accountant's meeting, 4 Nov · client 2/12) against the real API and database: the Done Deal opens the
 * client's account under 113; the accountant records collections as receive vouchers into a bank, each booking its own
 * revenue → the deal moves Approved → Partially (with «فاضل فلوس من الصفقة؟ أيوه») → Fully Collected, the bank goes up;
 * fully collected → each salesperson's commission is due on their own account under 21103.
 * Mohsen (sales) closes it; Nancy (Office Manager) approves; Ahmed Ashraf (accountant) collects.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { localDate } from "@places/domain";
import { call, session } from "./helpers.ts";
import { dealRestTick } from "../../worker/src/processors/deal-rest.ts";
import { workingDay } from "../../worker/src/calendar.ts";
import { balance, chart, cents, cleanFinance, find, fresh } from "./finance-helpers.ts";

const stamp = String(Date.now());
const C = `E2E-COL ${stamp}`;
const since = new Date();
let mohsen: string, nancy: string, ashraf: string, oldPct: unknown;
let dealId: string, bankId: string, revenueId: string, clientAccountId: string, mohsenId: string;

before(async () => {
  [mohsen, nancy, ashraf] = await Promise.all(["mohamed.mohsen@places-egy.com", "nancy.eslam@places-egy.com", "ahmed.ashraf@places-egy.com"].map((e) => session(e)));
  const m = await prisma.employee.findFirstOrThrow({ where: { user: { email: "mohamed.mohsen@places-egy.com" } } });
  const ali = await prisma.employee.findFirstOrThrow({ where: { user: { email: "ahmed.ali@places-egy.com" } } });
  mohsenId = m.id;
  oldPct = m.commissionPct;
  await prisma.employee.update({ where: { id: m.id }, data: { commissionPct: 30 } }); // the scheme isn't seeded (HR enters it)
  const leadId = (await prisma.lead.create({ data: {
    code: `L-C${stamp}`, name: `${C} عميل`, phones: [`0104${stamp.slice(-8)}`], area: "التجمع الخامس", type: "Rent", channel: "Facebook",
    assignedToId: m.id, assignedAt: new Date(), createdById: "e2e", stage: "NEAR_TO_CLOSE", qualified: true, createdAt: new Date(Date.now() - 3 * 24 * 3_600_000),
  } })).id;
  const unitId = (await prisma.unit.create({ data: { code: `U-C${stamp}`, type: "Rent", project: `${C} مشروع`, area: "التجمع الخامس", space: 300, condition: "Finished", pdfStatus: "confirmed", agentId: ali.id } })).id;
  const r = await call("/deals", { method: "POST", cookie: mohsen, body: { leadId, unitId, space: 300, type: "Rent", commissionOwner: "50000", commissionClient: "50000", withMe: [] } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  dealId = r.body.id;
  bankId = (await fresh(ashraf, C, "112", "بنك")).id;
  revenueId = (await fresh(ashraf, C, "41", "عمولات")).id;
});

after(async () => {
  await prisma.employee.update({ where: { id: mohsenId }, data: { commissionPct: oldPct as number } });
  const tcrs = (await prisma.tcr.findMany({ where: { dealId }, select: { id: true } })).map((t) => t.id);
  await prisma.auditLog.deleteMany({ where: { entityId: { in: tcrs } } }); // 5.15's corrections
  await prisma.tcr.deleteMany({ where: { dealId } }); // each collection's TCR (5.12)
  await prisma.payment.deleteMany({ where: { dealId } });
  const tl = (await prisma.employee.findUniqueOrThrow({ where: { id: mohsenId } })).teamLeaderId ?? "-";
  // 5.8: the TL's share posted by these collections too
  const posted = (await prisma.journalEntry.findMany({ where: { OR: [{ sourceId: dealId }, { source: "tl-commission", sourceId: { startsWith: `${tl}:` }, createdAt: { gte: since } }] }, select: { id: true } })).map((e) => e.id);
  const entries = [...posted, ...(await prisma.journalEntry.findMany({ where: { source: "reversal", sourceId: { in: posted } }, select: { id: true } })).map((e) => e.id)];
  await prisma.auditLog.deleteMany({ where: { entityId: { in: entries } } });
  await prisma.journalEntry.deleteMany({ where: { id: { in: entries } } });
  const sales = (await prisma.account.findMany({ where: { partyType: "sales", partyId: { in: [mohsenId, tl] }, createdAt: { gte: since } }, select: { id: true } })).map((a) => a.id);
  await prisma.auditLog.deleteMany({ where: { entityId: { in: sales } } });
  // client 14/12: every collection pays its TL now, so files running together share the TL's account — leave it to the last one
  await prisma.account.deleteMany({ where: { id: { in: sales }, lines: { none: {} } } });
  await cleanFinance(C, since);
  await prisma.auditLog.deleteMany({ where: { entityId: dealId } });
  await prisma.deal.deleteMany({ where: { id: dealId } });
  const files = (await prisma.lead.findMany({ where: { code: `L-C${stamp}`, clientId: { not: null } }, select: { clientId: true } })).map((l) => l.clientId!);
  await prisma.lead.deleteMany({ where: { code: `L-C${stamp}` } });
  await prisma.auditLog.deleteMany({ where: { entity: "Client", entityId: { in: files } } });
  await prisma.client.deleteMany({ where: { id: { in: files }, leads: { none: {} }, units: { none: {} } } });
  await prisma.unit.deleteMany({ where: { code: `U-C${stamp}` } });
  await prisma.$disconnect();
});

const collect = (cookie: string, body: object) => call(`/deals/${dealId}/collections`, { method: "POST", cookie, body });
/**
 * The salesperson's due account is shared with other files running at the same time (their deals pay him too): count
 * only what this deal posted on it — its own entries and the reversals of them.
 */
const dealBalance = async (accountId: string) => {
  const payments = (await prisma.payment.findMany({ where: { dealId }, select: { id: true } })).map((p) => p.id);
  const own = (await prisma.journalEntry.findMany({ where: { sourceId: { in: [dealId, ...payments] } }, select: { id: true } })).map((e) => e.id);
  const lines = await prisma.journalLine.findMany({ where: { accountId, entry: { OR: [{ id: { in: own } }, { source: "reversal", sourceId: { in: own } }] } }, select: { debit: true, credit: true } });
  return lines.reduce((t, l) => t + cents(l.credit.toFixed(2)) - cents(l.debit.toFixed(2)), 0);
};
/** «صفقة اتقفلت · حصّل عمولة» (M-02, meeting 4 Nov): this deal's line on the caller's «مهامي النهارده», or undefined. */
const task = async (cookie: string) => {
  const r = await call("/home/collect", { cookie });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return (r.body.items as Array<{ id: string; code: string; company: string; commission: string; remaining: string }>).find((x) => x.id === dealId);
};

test("client 2/12: the Done Deal opens the client's own account under 113 (113001…), once; collecting waits for the approval", async () => {
  const acc = await prisma.account.findFirstOrThrow({ where: { name: `${C} عميل`, partyType: "client" } }); // at registration
  assert.match(acc.code, /^113\d{3}$/);
  clientAccountId = acc.id;
  assert.equal((await collect(ashraf, { side: "client", toId: bankId, amount: "1000", revenueId })).status, 400); // not approved yet
  assert.equal(await task(ashraf), undefined); // «حصّل عمولة» comes with the approval, not before
  const r = await call(`/deals/${dealId}/review`, { method: "POST", cookie: nancy, body: { decision: "approve" } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const line = await task(ashraf);
  assert.equal(line?.commission, "100000.00");
  assert.equal(line?.remaining, "100000.00");
  assert.equal(line?.code, r.body.code);
  // M-02: the task is the accountant's; the salesperson on the deal and the Office Manager don't get it
  assert.equal((await call("/home/collect", { cookie: mohsen })).status, 403);
  assert.equal((await call("/home/collect", { cookie: nancy })).status, 403);
  assert.equal(await prisma.auditLog.count({ where: { module: "finance", entity: "Account", entityId: acc.id, action: "create" } }), 1);
});

test("5.3: only finance records a collection; each one needs the revenue line; less than expected asks «فاضل فلوس من الصفقة؟»", async () => {
  assert.equal((await collect(mohsen, { side: "client", toId: bankId, amount: "30000", revenueId })).status, 403);
  assert.equal((await collect(nancy, { side: "client", toId: bankId, amount: "30000", revenueId })).status, 403);
  assert.equal((await collect(ashraf, { side: "client", toId: bankId, amount: "30000" })).status, 400); // no revenue line
  assert.equal((await collect(ashraf, { side: "client", toId: revenueId, amount: "30000", revenueId, more: false })).status, 400); // not a safe / bank
  const unanswered = await collect(ashraf, { side: "client", toId: bankId, amount: "30000", revenueId });
  assert.equal(unanswered.status, 400);
  assert.equal(unanswered.body.error, "جاوب: فاضل فلوس من الصفقة؟");
  assert.equal((await collect(ashraf, { side: "client", toId: bankId, amount: "30000", revenueId, more: true, rest: "70000" })).status, 400); // no date
});

test("5.3 · 9.12: collecting 30,000 → Partially Collected, the client's account −30,000, the bank +30,000, 113 = its sub-accounts", async () => {
  assert.equal((await collect(ashraf, { side: "client", toId: bankId, amount: "30000", revenueId, invoice: "maybe", more: true, rest: "70000", restDueOn: localDate(new Date()) })).status, 400);
  // client 14/12 «الصفقة مقفولة بفاتورة؟»: the answer stays on the collection
  const r = await collect(ashraf, { side: "client", toId: bankId, amount: "30000", revenueId, invoice: "other", more: true, rest: "70000", restDueOn: localDate(new Date()) });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal((await call(`/deals/${dealId}`, { cookie: ashraf })).body.collections.at(-1).invoice, "other");
  assert.equal(r.body.status, "Partially Collected");
  assert.equal(r.body.collected, "30000.00");
  assert.equal(r.body.remaining, "70000.00"); // what Ahmed said is left
  const line = await task(ashraf);
  assert.equal(line?.remaining, "70000.00"); // still waiting for the rest
  assert.deepEqual(line?.rest, { amount: "70000.00", dueOn: localDate(new Date()), due: true });
  assert.match(r.body.move, /^MV-\d+$/);
  assert.equal(await balance(ashraf, bankId), cents("30000"));
  assert.equal(await balance(ashraf, revenueId), cents("30000")); // client 2/12: each collection books its own revenue
  assert.equal(await balance(ashraf, clientAccountId), 0); // received against it, booked against it
  const move = await prisma.treasuryMove.findFirstOrThrow({ where: { no: Number(r.body.move.slice(3)) } });
  assert.equal(move.kind, "receive");
  assert.equal(move.accountId, clientAccountId);
  const ar = find(await chart(ashraf), "113")!;
  assert.equal(cents(ar.balance), ar.children.reduce((s, c) => s + cents(c.balance), 0));
  assert.equal((await call(`/deals/${dealId}`, { cookie: ashraf })).body.status, "Partially Collected");
  assert.ok(await prisma.auditLog.findFirst({ where: { module: "deals", entityId: dealId, action: "collect" } }));
});

test("client 2/12: on the remainder's day the accountant is told, once; it's on «محتاج انتباهك»", async () => {
  const ahmed = await prisma.user.findUniqueOrThrow({ where: { email: "ahmed.ashraf@places-egy.com" } });
  const code = (await prisma.deal.findUniqueOrThrow({ where: { id: dealId } })).code;
  const told = () => prisma.notification.count({ where: { userId: ahmed.id, event: "finance.deal_rest", text: { contains: `باقي تحصيل ${code} ` } } });
  let t = new Date();
  while (!(await workingDay(t))) t = new Date(t.getTime() + 86_400_000); // the job does nothing on a day off (the configured calendar)
  await dealRestTick(t);
  assert.equal(await told(), 1);
  await dealRestTick(t);
  assert.equal(await told(), 1); // once
  assert.ok((await prisma.payment.findFirstOrThrow({ where: { dealId } })).restNotifiedAt);
  const admin = await session("ahmed.eslam@places-egy.com"); // management's dashboard, which reads finance
  const dash = (await call("/dashboard/ahmed", { cookie: admin })).body;
  const line = dash.attention?.find((x: { key: string }) => x.key === "dealRest");
  assert.ok(line?.items?.some((i: { href: string }) => i.href === `/deals?open=${dealId}`), JSON.stringify(dash.attention?.map((x: { key: string }) => x.key)));
});

test("5.15: finance corrects the 30,000 to 35,000 and back — the entry is reversed and posted again, the audit keeps both", async () => {
  const tcr = (await call(`/deals/${dealId}`, { cookie: ashraf })).body.tcrs[0] as { id: string; amount: string };
  const edit = (cookie: string, body: object) => call(`/deals/${dealId}/tcrs/${tcr.id}`, { method: "PUT", cookie, body });
  assert.equal((await edit(mohsen, { amount: "35000", reason: "المبلغ اتسجّل غلط" })).status, 403); // sales: no finance edit
  assert.equal((await edit(nancy, { amount: "35000", reason: "المبلغ اتسجّل غلط" })).status, 403);
  assert.equal((await edit(ashraf, { amount: "35000", reason: " " })).status, 400); // the reason is required
  const r = await edit(ashraf, { amount: "35000", reason: "المبلغ اتسجّل غلط" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.status, "Partially Collected");
  assert.equal(r.body.tcrs[0].amount, "35000.00");
  assert.deepEqual(r.body.tcrs[0].edited, { from: "30000.00", reason: "المبلغ اتسجّل غلط" });
  assert.equal(await balance(ashraf, bankId), cents("35000"));
  assert.equal(await balance(ashraf, clientAccountId), 0);
  assert.equal(await balance(ashraf, revenueId), cents("35000")); // its own entry was reversed and posted again
  assert.equal((await task(ashraf))?.remaining, "70000.00"); // the remainder Ahmed gave stays
  const payment = await prisma.payment.findFirstOrThrow({ where: { dealId } });
  const move = await prisma.treasuryMove.findUniqueOrThrow({ where: { id: payment.moveId! } });
  assert.equal(move.amount.toFixed(2), "35000.00");
  // the old entry has its reversal; every entry stays balanced
  const reversal = await prisma.journalEntry.findFirstOrThrow({ where: { source: "reversal", memo: { contains: "المبلغ اتسجّل غلط" } }, include: { lines: true } });
  assert.equal(reversal.lines.reduce((s, l) => s + cents(l.debit.toFixed(2)) - cents(l.credit.toFixed(2)), 0), 0);
  const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityId: tcr.id, action: "edit-collection" } });
  assert.equal((audit.before as { amount: string }).amount, "30000.00");
  assert.equal((audit.after as { amount: string }).amount, "35000.00");
  const back = await edit(ashraf, { amount: "30000", reason: "رجوع للمبلغ الصح" });
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.equal(await balance(ashraf, bankId), cents("30000"));
  assert.equal(await balance(ashraf, revenueId), cents("30000"));
});

test("5.3 · 9.12: the rest → Fully Collected; each salesperson's commission is due under 21103; nothing more to collect", async () => {
  // the client's side is covered, the owner's not yet: still asked
  assert.equal((await collect(ashraf, { side: "client", toId: bankId, amount: "20000", revenueId, more: true, rest: "50000", restDueOn: localDate(new Date()) })).status, 201);
  const r = await collect(ashraf, { side: "owner", toId: bankId, amount: "50000", revenueId }); // both covered: no question
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.status, "Fully Collected");
  assert.equal(await task(ashraf), undefined); // collected → off the accountant's list
  assert.equal(await balance(ashraf, clientAccountId), 0);
  assert.equal(await balance(ashraf, revenueId), cents("100000")); // 30,000 + 20,000 + 50,000
  const due = await prisma.account.findUniqueOrThrow({ where: { partyType_partyId: { partyType: "sales", partyId: mohsenId } } });
  assert.match(due.code, /^21103\d{2}$/);
  // the only Buyer takes the Buyer half (50,000) at a 30% scheme; the Seller waits for Manar (5.5)
  assert.equal(await dealBalance(due.id), cents("15000"));
  assert.equal((await collect(ashraf, { side: "owner", toId: bankId, amount: "1", revenueId })).status, 400);
});

test("5.15 on a fully collected deal: a corrected collection moves the Buyer's due on 21103 by the difference, at his frozen %", async () => {
  const tcr = ((await call(`/deals/${dealId}`, { cookie: ashraf })).body.tcrs as Array<{ id: string; side: string }>).find((t) => t.side === "owner")!;
  const edit = (cookie: string, amount: string, reason: string) => call(`/deals/${dealId}/tcrs/${tcr.id}`, { method: "PUT", cookie, body: { amount, reason } });
  const due = await prisma.account.findUniqueOrThrow({ where: { partyType_partyId: { partyType: "sales", partyId: mohsenId } } });
  assert.equal((await edit(mohsen, "60000", "المالك دفع زيادة")).status, 403); // sales: no finance edit
  assert.equal(await dealBalance(due.id), cents("15000"));
  await prisma.employee.update({ where: { id: mohsenId }, data: { commissionPct: 40 } }); // Q1: a later scheme doesn't move this deal
  const r = await edit(ashraf, "60000", "المالك دفع زيادة");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.status, "Fully Collected");
  assert.equal(await dealBalance(due.id), cents("16500")); // the Buyer half of 110,000 at the 30% frozen when it was posted
  const back = await edit(ashraf, "50000", "رجوع للمبلغ الصح");
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.equal(await dealBalance(due.id), cents("15000")); // booked back the other way
  await prisma.employee.update({ where: { id: mohsenId }, data: { commissionPct: 30 } });
});

test("12 · 9.6: cancelling the collected deal reverses its revenue and commission once; the cash stays owed to the client", async () => {
  const cancel = (cookie: string, reason = "العميل رجع في كلامه") => call(`/deals/${dealId}/cancel`, { method: "POST", cookie, body: { reason } });
  assert.equal((await cancel(mohsen)).status, 403);
  assert.equal((await cancel(ashraf)).status, 403);
  assert.equal((await cancel(nancy, " ")).status, 400);
  const r = await cancel(nancy);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.status, "Cancelled");
  assert.equal(r.body.reversed.length, 6); // the sales commission entry, its 2 corrections (5.15) and each of the 3 collections' own entry
  const due = await prisma.account.findUniqueOrThrow({ where: { partyType_partyId: { partyType: "sales", partyId: mohsenId } } });
  assert.equal(await balance(ashraf, revenueId), 0);
  assert.equal(await dealBalance(due.id), 0);
  assert.equal(await balance(ashraf, clientAccountId), -cents("100000")); // the collected cash is now owed back to the client
  assert.equal(await balance(ashraf, bankId), cents("100000"));
  assert.equal((await cancel(nancy)).status, 400); // once
  const payments = (await prisma.payment.findMany({ where: { dealId }, select: { id: true } })).map((p) => p.id);
  const posted = (await prisma.journalEntry.findMany({ where: { sourceId: { in: [dealId, ...payments] } }, select: { id: true } })).map((e) => e.id);
  assert.equal(await prisma.journalEntry.count({ where: { source: "reversal", sourceId: { in: posted } } }), 10); // + the 4 the corrections reversed (5.15)
  assert.ok(await prisma.auditLog.findFirst({ where: { module: "deals", entityId: dealId, action: "cancel" } }));
});

test("review Q3 «رد فلوس للعميل»: finance pays the cancelled deal's cash back from the bank to the client's account, up to his credit", async () => {
  const refund = (cookie: string, amount: string) => call("/finance/moves", { method: "POST", cookie, body: { kind: "pay", fromId: bankId, accountId: clientAccountId, amount, party: `${C} عميل`, memo: `${C} رد فلوس` } });
  const offered = (await call("/finance/cash", { cookie: ashraf })).body.refunds.find((r: { id: string }) => r.id === clientAccountId);
  assert.equal(offered?.credit, "100000.00"); // the pay voucher offers him with what he has with us
  assert.equal((await refund(mohsen, "1000")).status, 403);
  assert.equal((await refund(ashraf, "100000.01")).status, 400); // never above his credit
  const r = await refund(ashraf, "40000");
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(await balance(ashraf, clientAccountId), -cents("60000"));
  assert.equal(await balance(ashraf, bankId), cents("60000"));
  const statement = (await call(`/finance/accounts/${clientAccountId}/ledger`, { cookie: ashraf })).body;
  assert.ok(statement.lines.some((l: { nature: string; debit: string }) => l.nature === "رد فلوس للعميل" && l.debit === "40000.00"), "on his account statement");
  assert.ok(await prisma.auditLog.findFirst({ where: { module: "finance", entity: "TreasuryMove", entityId: r.body.move.id } }));
  // the rest, then nothing left to give back
  assert.equal((await refund(ashraf, "60000")).status, 201);
  assert.equal((await refund(ashraf, "1")).status, 400);
});
