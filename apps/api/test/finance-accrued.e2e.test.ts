/**
 * «المصروفات المستحقة» on the finance dashboard (client 2/12): 211's balance by its sub-accounts and their people, from
 * the chart's own balances. The accountant reads it, a salesperson gets 403.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { call, session } from "./helpers.ts";
import { cents, cleanFinance, fresh, runPrefix } from "./finance-helpers.ts";

const PREFIX = runPrefix("accrued"), since = new Date();
interface Line { id: string; code: string; name: string; balance: string }
let ashraf: string, mohsen: string;

before(async () => {
  [ashraf, mohsen] = await Promise.all(["ahmed.ashraf@places-egy.com", "mohamed.mohsen@places-egy.com"].map((e) => session(e)));
});
after(async () => { await cleanFinance(PREFIX, since); await prisma.$disconnect(); });

test("client 2/12: the total is 211's sub-accounts summed, grouped by parent with each account under it; sales 403", async () => {
  const rent = await fresh(ashraf, PREFIX, "21102", "ايجار فرع", "12500.00");
  const r = await call("/finance/accrued", { cookie: ashraf });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const v = r.body as { asOf: string; balance: string; groups: (Line & { items: Line[] })[] };
  assert.match(v.asOf, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(v.groups.reduce((s, g) => s + cents(g.balance), 0), cents(v.balance));
  assert.ok(v.groups.every((g) => g.code.startsWith("211") && g.code.length === 5));
  const g = v.groups.find((x) => x.code === "21102")!;
  assert.deepEqual(g.items.find((i) => i.id === rent.id), { id: rent.id, code: rent.code, name: rent.name, balance: "12500.00" });
  assert.equal(g.items.reduce((s, i) => s + cents(i.balance), 0), cents(g.balance));

  assert.equal((await call("/finance/accrued", { cookie: mohsen })).status, 403);
});
