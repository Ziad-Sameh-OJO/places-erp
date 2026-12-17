/**
 * Client 29/11: «أحمد أشرف اللي يعمل إقفال آخر السنة، ولا منقفلش التعديلات على السنة القديمة». The accountant closes
 * 2025: one entry on 31 Dec moves its result into 33, 34 keeps only the years not closed; a 2025 entry can still be
 * edited, the year then shows changed, and closing again rewrites the same entry. Sales get 403 («خزنة الدولار»: usd-safe.e2e).
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { call, session } from "./helpers.ts";
import { cents, chart, cleanFinance, find, fresh, runPrefix } from "./finance-helpers.ts";

const START = new Date();
const P = runPrefix("year-close");
let ahmed: string, sales: string;
let safe: { id: string }, revenue: { id: string };
let entryId = "";
// the shared database may already hold a 2025 close: put it back as it was afterwards
let previous: { id: string; date: Date; memo: string; lines: { accountId: string; debit: string; credit: string }[] } | null = null;

before(async () => {
  [ahmed, sales] = await Promise.all(["ahmed.ashraf@places-egy.com", "mohamed.mohsen@places-egy.com"].map((e) => session(e)));
  safe = await fresh(ahmed, P, "111", "خزينة", "1000");
  revenue = await fresh(ahmed, P, "42", "إيراد");
  const e = await prisma.journalEntry.findFirst({ where: { source: "year-close", sourceId: "2025" }, include: { lines: true } });
  previous = e && { id: e.id, date: e.date, memo: e.memo, lines: e.lines.map((l) => ({ accountId: l.accountId, debit: l.debit.toFixed(2), credit: l.credit.toFixed(2) })) };
});

after(async () => {
  await cleanFinance(P, START);
  const close = await prisma.journalEntry.findFirst({ where: { source: "year-close", sourceId: "2025" }, select: { id: true } });
  if (close) await prisma.auditLog.deleteMany({ where: { entityId: close.id, at: { gte: START } } });
  if (previous) await prisma.journalEntry.update({ where: { id: previous.id }, data: { date: previous.date, memo: previous.memo, lines: { deleteMany: {}, create: previous.lines } } });
  else if (close) await prisma.journalEntry.delete({ where: { id: close.id } });
  await prisma.$disconnect();
});

const year2025 = async () => ((await call("/finance/years", { cookie: ahmed })).body as { year: string; net: string; closed: string | null; status: string; entryId: string | null }[]).find((y) => y.year === "2025")!;

test("a past month is open now: a 2025 entry posts (client 29/11)", async () => {
  const r = await call("/finance/journal", { method: "POST", cookie: ahmed, body: { date: "2025-06-15", memo: `${P} إيراد 2025`, lines: [{ accountId: safe.id, debit: "1000", credit: "0" }, { accountId: revenue.id, debit: "0", credit: "1000" }] } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  entryId = r.body.entry.id;
});

test("the accountant closes 2025: one entry on 31 Dec into 33; 34 keeps only the open years; sales 403", async () => {
  assert.equal((await call("/finance/years", { cookie: sales })).status, 403);
  assert.equal((await call("/finance/years/close", { method: "POST", cookie: sales, body: { year: "2025" } })).status, 403);
  assert.equal((await call("/finance/years/close", { method: "POST", cookie: ahmed, body: { year: "2026" } })).status, 400); // not over yet
  const y = await year2025();
  assert.notEqual(y.status, "closed"); // this file's revenue moved it
  const r = await call("/finance/years/close", { method: "POST", cookie: ahmed, body: { year: "2025" } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.status, "closed");
  assert.equal(r.body.closed, y.net);
  const e = await prisma.journalEntry.findUniqueOrThrow({ where: { id: r.body.entryId }, include: { lines: { include: { account: { select: { code: true } } } } } });
  assert.equal(e.date.toISOString().slice(0, 10), "2025-12-31");
  assert.equal(e.source, "year-close");
  const re = e.lines.find((l) => l.account.code === "33")!;
  assert.equal(cents(re.credit.toFixed(2)) - cents(re.debit.toFixed(2)), cents(y.net));
  assert.ok(await prisma.auditLog.findFirst({ where: { entityId: e.id, action: "post" } }));
  // 34 = revenue − expenses of all time − what the closes moved to 33: the closed years are out of it
  const c = await chart(ahmed);
  const closes = await prisma.journalLine.findMany({ where: { entry: { source: "year-close" }, account: { code: "33" } } });
  const closedTotal = closes.reduce((s, l) => s + cents(l.credit.toFixed(2)) - cents(l.debit.toFixed(2)), 0);
  assert.equal(cents(find(c, "34")!.balance), cents(find(c, "4")!.balance) - cents(find(c, "5")!.balance) - closedTotal);
  assert.equal((await call("/finance/years/close", { method: "POST", cookie: ahmed, body: { year: "2025" } })).status, 400); // same result again
});

test("editing a 2025 entry still works; the year shows changed; closing again rewrites the same entry (audited)", async () => {
  const before = await year2025();
  const body = { date: "2025-06-15", memo: `${P} إيراد 2025 اتعدّل`, lines: [{ accountId: safe.id, debit: "1500", credit: "0" }, { accountId: revenue.id, debit: "0", credit: "1500" }] };
  const ed = await call(`/finance/journal/${entryId}`, { method: "PUT", cookie: ahmed, body });
  assert.equal(ed.status, 200, JSON.stringify(ed.body));
  const stale = await year2025();
  assert.equal(stale.status, "stale");
  assert.equal(cents(stale.net) - cents(before.net), 500_00);
  const r = await call("/finance/years/close", { method: "POST", cookie: ahmed, body: { year: "2025" } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.entryId, before.entryId);
  assert.equal(r.body.closed, stale.net);
  assert.ok(await prisma.auditLog.findFirst({ where: { entityId: before.entryId!, action: "update" } }));
});
