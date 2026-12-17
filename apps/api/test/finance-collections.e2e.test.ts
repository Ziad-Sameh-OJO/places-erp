/**
 * Client 17/12: «التحصيلات» back under «المالية» (the contracts taken off on 14/12): the accountant reads the month's
 * collections report from finance's route, a salesperson gets 403, a bad month is refused.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { call, session } from "./helpers.ts";

let ashraf: string, mohsen: string;
before(async () => {
  [ashraf, mohsen] = await Promise.all(["ahmed.ashraf@places-egy.com", "mohamed.mohsen@places-egy.com"].map((e) => session(e)));
});
after(async () => { await prisma.$disconnect(); });

test("finance's «التحصيلات»: the accountant reads it, a salesperson doesn't", async () => {
  const month = new Date().toISOString().slice(0, 7);
  const r = await call(`/finance/collections?month=${month}`, { cookie: ashraf });
  assert.equal(r.status, 200);
  assert.equal(r.body.month, month);
  assert.ok(Array.isArray(r.body.items));
  assert.ok(Array.isArray(r.body.aging));
  assert.equal((await call(`/finance/collections?month=${month}`, { cookie: mohsen })).status, 403);
  assert.equal((await call("/finance/collections?month=2026-13", { cookie: ashraf })).status, 400);
});
