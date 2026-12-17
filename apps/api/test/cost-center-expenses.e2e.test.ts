/**
 * Client 17/12 «كشف مصروف» on the Cost Center: an expense with its sub-accounts, a period, and the person who spent it
 * (the recipient picked from the employees). The accountant reads it, a salesperson gets 403.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { call, session } from "./helpers.ts";
import { cleanFinance, fresh, runPrefix } from "./finance-helpers.ts";

const P = runPrefix("cc-exp");
const START = new Date();
let ahmed: string, sales: string, bank: { id: string }, line: { id: string }, person: { userId: string; name: string };

before(async () => {
  [ahmed, sales] = await Promise.all(["ahmed.ashraf@places-egy.com", "mohamed.mohsen@places-egy.com"].map((e) => session(e)));
  bank = await fresh(ahmed, P, "112", "بنك", "20000");
  line = await fresh(ahmed, P, "5317", "ضيافة");
  person = await prisma.employee.findFirstOrThrow({ where: { user: { email: "mohamed.mohsen@places-egy.com" } }, select: { userId: true, name: true } });
});
after(async () => { await cleanFinance(P, START); await prisma.$disconnect(); });

test("the expense statement: by account, period and the person who spent it; 403 without finance", async () => {
  const pay = (party: string, amount: string, date: string) => call("/finance/moves", { method: "POST", cookie: ahmed, body: { kind: "pay", fromId: bank.id, accountId: line.id, amount, party, memo: `${P} ${party}`, date } });
  assert.equal((await pay(person.name, "300", "2026-12-10")).status, 201);
  assert.equal((await pay("مورد بره", "200", "2026-12-11")).status, 201);
  assert.equal((await pay(person.name, "50", "2026-11-05")).status, 201);
  const q = (qs: string) => call(`/finance/cost-center/expenses?accountId=${line.id}&${qs}`, { cookie: ahmed });
  const all = (await q("from=2026-12-01&to=2026-12-31")).body;
  assert.equal(all.lines.length, 2);
  assert.equal(Number(all.total), 500);
  const his = (await q(`from=2026-12-01&to=2026-12-31&person=${person.userId}`)).body;
  assert.deepEqual(his.lines.map((l: { amount: string; person: string }) => [Number(l.amount), l.person]), [[300, person.name]]);
  assert.equal(Number((await q(`person=${person.userId}`)).body.total), 350); // any period
  // the parent (53…) holds its sub-account's lines
  const parent = (await prisma.account.findUniqueOrThrow({ where: { id: line.id }, select: { parentId: true } })).parentId!;
  const up = (await call(`/finance/cost-center/expenses?accountId=${parent}&from=2026-12-01&to=2026-12-31&person=${person.userId}`, { cookie: ahmed })).body;
  assert.ok(up.lines.some((l: { memo: string }) => l.memo === `${P} ${person.name}`));
  assert.equal((await call(`/finance/cost-center/expenses`, { cookie: sales })).status, 403);
});
