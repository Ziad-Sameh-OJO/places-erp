/**
 * 9.13 · manual journal entries and 9.8 · periods (M-07, the accountant's meeting 4 Nov): «قيد يومية جديد» posts
 * JV-M… with «قيد يدوي», moves the tree and shows its effect; refused unless balanced, two lines, an open month;
 * editing a posted manual entry needs finance «approve» and is audited (43). Closing the month is approve-only; past months stay open unless closed by hand (client 29/11).
 * (The close itself isn't run here: test files run in parallel and a closed month would stop the others.)
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { call, session } from "./helpers.ts";
import { balance, cleanFinance, fresh, runPrefix } from "./finance-helpers.ts";

const START = new Date();
const P = runPrefix("journal");
let safe: { id: string; code: string }, exp: { id: string; code: string };
let ahmed: string, sales: string, admin: string, mokhtar: string;
const entries: string[] = [];
interface Node { id: string; code: string; balance: string; children: Node[] }
const find = (nodes: Node[], code: string): Node | undefined => { for (const n of nodes) { if (n.code === code) return n; const c = find(n.children, code); if (c) return c; } return undefined; };
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
const chart = async () => (await call("/finance/accounts", { cookie: ahmed })).body.roots as Node[];
const entry = async (body: Record<string, unknown>, cookie = ahmed) => {
  const r = await call("/finance/journal", { method: "POST", cookie, body: { date: today(), memo: `${P} قيد`, ...body } });
  if (r.status === 201) entries.push(r.body.entry.id);
  return r;
};

before(async () => {
  const adminEmail = (await prisma.user.findFirstOrThrow({ where: { roles: { some: { role: { key: "admin" } } } }, select: { email: true } })).email;
  [ahmed, sales, admin, mokhtar] = await Promise.all(["ahmed.ashraf@places-egy.com", "mohamed.mohsen@places-egy.com", adminEmail, "mokhtar.gamal@places-egy.com"].map((e) => session(e)));
  safe = await fresh(ahmed, P, "111", "خزينة", "1000");
  exp = await fresh(ahmed, P, "52", "بوفيه");
});
after(async () => { await cleanFinance(P, START); await prisma.$disconnect(); });

test("a manual entry: JV-M…, «قيد يدوي», the tree moves, the effect shows (9.13)", async () => {
  const safe0 = await balance(ahmed, safe.id), exp0 = await balance(ahmed, exp.id);
  const r = await entry({ lines: [{ accountId: exp.id, debit: "120", credit: "0" }, { accountId: safe.id, debit: "0", credit: "120" }] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.match(r.body.entry.no, /^JV-M\d+$/);
  assert.equal(r.body.entry.nature, "قيد يدوي");
  assert.equal(await balance(ahmed, exp.id), exp0 + 120_00);
  assert.equal(await balance(ahmed, safe.id), safe0 - 120_00);
  assert.deepEqual(r.body.effect.map((e: { code: string }) => e.code).sort(), [safe.code, exp.code].sort());
  const ledger = (await call(`/finance/accounts/${exp.id}/ledger`, { cookie: ahmed })).body;
  assert.ok(ledger.lines.some((l: { entryId: string; no: string }) => l.entryId === r.body.entry.id && l.no.startsWith("JV-M")));
});

test("refusals: unbalanced, one line, a line both sides, a parent, no permission; last month is still open (client 29/11)", async () => {
  const c = await chart(), a = safe.id, b = exp.id;
  assert.equal((await entry({ lines: [{ accountId: b, debit: "100", credit: "0" }, { accountId: a, debit: "0", credit: "90" }] })).body.error, "القيد مش متوازن: المدين لازم يساوي الدائن");
  assert.equal((await entry({ lines: [{ accountId: b, debit: "100", credit: "0" }] })).status, 400);
  assert.equal((await entry({ lines: [{ accountId: b, debit: "100", credit: "100" }, { accountId: a, debit: "0", credit: "0" }] })).status, 400);
  assert.equal((await entry({ lines: [{ accountId: find(c, "52")!.id, debit: "10", credit: "0" }, { accountId: a, debit: "0", credit: "10" }] })).status, 400);
  const d = new Date(`${today().slice(0, 7)}-01T00:00:00Z`); d.setUTCDate(0); // the last day of last month
  const last = await entry({ date: d.toISOString().slice(0, 10), lines: [{ accountId: b, debit: "10", credit: "0" }, { accountId: a, debit: "0", credit: "10" }] });
  const shut = await prisma.financePeriod.findUnique({ where: { month: d.toISOString().slice(0, 7) } }); // only a hand close shuts it
  assert.equal(last.status, shut ? 400 : 201, JSON.stringify(last.body));
  assert.equal((await entry({ lines: [{ accountId: b, debit: "10", credit: "0" }, { accountId: a, debit: "0", credit: "10" }] }, sales)).status, 403);
  assert.equal((await entry({ lines: [{ accountId: b, debit: "10", credit: "0" }, { accountId: a, debit: "0", credit: "10" }] }, admin)).status, 403);
});

test("editing a manual entry: finance «approve» only, same number, audited before → after (M-07 43)", async () => {
  const a = safe.id, b = exp.id;
  const r = await entry({ lines: [{ accountId: b, debit: "50", credit: "0" }, { accountId: a, debit: "0", credit: "50" }] });
  const body = { date: today(), memo: `${P} اتعدّل`, lines: [{ accountId: b, debit: "75", credit: "0" }, { accountId: a, debit: "0", credit: "75" }] };
  assert.equal((await call(`/finance/journal/${r.body.entry.id}`, { method: "PUT", cookie: mokhtar, body })).status, 403);
  const ok = await call(`/finance/journal/${r.body.entry.id}`, { method: "PUT", cookie: ahmed, body });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.entry.no, r.body.entry.no);
  assert.equal(ok.body.entry.debit, "75.00");
  const log = await prisma.auditLog.findFirst({ where: { entity: "JournalEntry", entityId: r.body.entry.id, action: "update" } });
  assert.ok(log);
  // an automatic entry (this file's own safe's opening) isn't edited here; any automatic entry could be another
  // file's, removed by its cleanup in between (404)
  const opening = await prisma.journalEntry.findFirstOrThrow({ where: { source: "opening", sourceId: safe.id }, select: { id: true } });
  assert.equal((await call(`/finance/journal/${opening.id}`, { method: "PUT", cookie: ahmed, body })).status, 400);
});

test("periods: this month open, last month open unless closed by hand (client 29/11); closing is approve-only (9.8)", async () => {
  const p = (await call("/finance/periods", { cookie: ahmed })).body;
  assert.equal(p.length, 6);
  assert.equal(p.at(-1).status, "open");
  assert.equal(p.at(-2).status, (await prisma.financePeriod.findUnique({ where: { month: p.at(-2).month } }))?.status ?? "open");
  assert.equal((await call("/finance/periods", { cookie: sales })).status, 403);
  assert.equal((await call("/finance/periods/close", { method: "POST", cookie: admin, body: { kind: "month" } })).status, 403);
  assert.equal((await call("/finance/periods/close", { method: "POST", cookie: mokhtar, body: { kind: "month" } })).status, 403);
});
