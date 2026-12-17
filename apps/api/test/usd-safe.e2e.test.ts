/**
 * Client 2/12: «خزنة الدولار» is 11106 under «الخزينة» and the company's dollar balance comes from it. A dollar move
 * records the dollars and the day's rate and posts dollars × rate in pounds between 11106 and the account the
 * accountant picks; the owners' dashboard «رصيد الدولار» moves by the dollars; no more out than it holds; a pounds-only
 * voucher can't touch it; sales get 403.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import type { AccountLedger, AhmedDashboard, UsdBoxView } from "@places/contracts";
import { call, session } from "./helpers.ts";
import { balance, cents, chart, cleanFinance, find, fresh, runPrefix } from "./finance-helpers.ts";

const START = new Date();
const P = runPrefix("usd-safe");
let accountant: string, owner: string, sales: string;
let safe: { id: string };

before(async () => {
  [accountant, owner, sales] = await Promise.all(["ahmed.ashraf@places-egy.com", "ahmed.eslam@places-egy.com", "mohamed.mohsen@places-egy.com"].map((e) => session(e)));
  safe = await fresh(accountant, P, "111", "خزينة", "60000");
});

after(async () => {
  const ids = (await prisma.usdMove.findMany({ where: { note: { startsWith: P } }, select: { id: true } })).map((m) => m.id);
  await prisma.auditLog.deleteMany({ where: { entityId: { in: ids } } });
  await prisma.usdMove.deleteMany({ where: { id: { in: ids } } });
  await cleanFinance(P, START); // the entries touch this file's safe: they go with it
  await prisma.$disconnect();
});

const box = async () => (await call("/finance/usd", { cookie: accountant })).body as UsdBoxView;
const dashUsd = async () => cents(((await call("/dashboard/ahmed", { cookie: owner })).body as AhmedDashboard).balances.usd!);
const move = (body: Record<string, string>, cookie = accountant) =>
  call("/finance/usd", { method: "POST", cookie, body: { date: "2026-11-01", direction: "in", amount: "1000", rate: "50", counterId: safe.id, note: `${P} دولار`, ...body } });
const lines = async (amount: string, direction: string) => {
  const m = await prisma.usdMove.findFirstOrThrow({ where: { note: `${P} دولار`, amount, direction } });
  return (await prisma.journalLine.findMany({ where: { entryId: m.entryId! }, include: { account: { select: { id: true, code: true } } } }))
    .map((l) => ({ account: l.account.code === "11106" ? "11106" : l.account.id, debit: cents(l.debit.toFixed(2)), credit: cents(l.credit.toFixed(2)) }))
    .sort((x, y) => y.debit - x.debit); // the debit line first
};

test("11106 «خزنة الدولار» sits under 111 as a fixed safe", async () => {
  const usd = find(await chart(accountant), "111")!.children.find((c) => c.code === "11106");
  assert.ok(usd);
  const a = await prisma.account.findUniqueOrThrow({ where: { code: "11106" } });
  assert.deepEqual([a.name, a.kind, a.fixed, a.nature], ["خزنة الدولار", "treasury", true, "dr"]);
});

test("$1,000 in at 50 posts Dr 11106 50,000 / Cr the safe; the dollar balance and the dashboard move by 1,000 (audited)", async () => {
  const [b0, d0, s0] = [cents((await box()).balance), await dashUsd(), await balance(accountant, safe.id)];
  const r = await move({});
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(cents(r.body.balance), b0 + 1_000_00);
  assert.equal(await dashUsd(), d0 + 1_000_00);
  assert.deepEqual(await lines("1000", "in"), [{ account: "11106", debit: 50_000_00, credit: 0 }, { account: safe.id, debit: 0, credit: 50_000_00 }]);
  assert.equal(await balance(accountant, safe.id), s0 - 50_000_00);
  const mine = (r.body as UsdBoxView).moves.find((m) => m.note === `${P} دولار`)!;
  assert.deepEqual([mine.rate, mine.egp], ["50", "50000.00"]);
  assert.match(mine.entry!, /^JV-\d+$/);
  assert.equal(find(await chart(accountant), "11106")!.usd, (r.body as UsdBoxView).balance); // «$ X» next to its pounds
  assert.ok(await prisma.auditLog.findFirst({ where: { entity: "UsdMove", entityId: mine.id, action: "create" } }));
});

test("out: Dr the other account / Cr 11106 at the day's rate; above the dollar balance is refused", async () => {
  const r = await move({ direction: "out", amount: "250", rate: "52" });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(await lines("250", "out"), [{ account: safe.id, debit: 13_000_00, credit: 0 }, { account: "11106", debit: 0, credit: 13_000_00 }]);
  const over = await move({ direction: "out", amount: String(cents((await box()).balance) / 100 + 1) });
  assert.equal(over.status, 400);
  assert.equal(over.body.error, "رصيد خزنة الدولار مش مكفّي");
});

test("the statement of 11106 runs in dollars too: each move ± and the dollars after it end at the box's balance (review item 4)", async () => {
  const usdId = (await prisma.account.findUniqueOrThrow({ where: { code: "11106" } })).id;
  const l = (await call(`/finance/accounts/${usdId}/ledger`, { cookie: accountant })).body as AccountLedger;
  const mineIn = l.lines.find((x) => x.memo.includes(P) && x.usd === "1000.00"), mineOut = l.lines.find((x) => x.memo.includes(P) && x.usd === "-250.00");
  assert.ok(mineIn && mineOut, JSON.stringify(l.lines.slice(-3)));
  assert.equal(cents(mineOut.usdBalance!) - cents(mineIn.usdBalance!), -250_00);
  assert.equal(l.lines.at(-1)!.usdBalance, (await box()).balance);
});

test("buying dollars needs the pounds in the safe; a pounds-only voucher can't move 11106", async () => {
  const short = await move({ amount: "100000", rate: "50" }); // 5,000,000 EGP from a safe holding 23,000
  assert.equal(short.status, 400);
  assert.match(short.body.error, /مش كفاية/);
  const usdId = (await prisma.account.findUniqueOrThrow({ where: { code: "11106" } })).id;
  const v = await call("/finance/moves", { method: "POST", cookie: accountant, body: { kind: "transfer", fromId: safe.id, toId: usdId, amount: "10", memo: `${P} تحويل` } });
  assert.equal(v.status, 400);
  assert.equal(v.body.error, "خزنة الدولار بتتحرك من كارت «خزنة الدولار» بالمبلغ بالدولار وسعره");
  assert.equal((await move({ rate: "0" })).status, 400);
  assert.equal((await move({ counterId: usdId })).status, 400);
});

test("sales get 403", async () => {
  assert.equal((await call("/finance/usd", { cookie: sales })).status, 403);
  assert.equal((await move({}, sales)).status, 403);
});
