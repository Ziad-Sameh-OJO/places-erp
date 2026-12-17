/**
 * client 14/12 «عايزه الداشبورد بتاعتي يكون فيها ملخص لكل حاجه» (Manar): the inventory summary on her dashboard —
 * the tiles, the tabs, what waits for her and the latest units; a person without the inventory can't read it.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { call, session } from "./helpers.ts";

let manar: string, hr: string;
before(async () => {
  [manar, hr] = await Promise.all(["manarahmed@places-egy.com", "hr.manager@places-egy.com"].map((e) => session(e)));
});
after(async () => { await prisma.$disconnect(); });

test("client 14/12: HR can't read the inventory summary", async () => {
  assert.equal((await call("/inventory/units/overview", { cookie: hr })).status, 403);
});

test("client 14/12: Manar's dashboard summary matches the sheet's own tiles and tabs", async () => {
  const [o, s, tabs] = await Promise.all(["/inventory/units/overview", "/inventory/units/summary", "/inventory/units/tabs"].map((p) => call(p, { cookie: manar })));
  assert.equal(o.status, 200, JSON.stringify(o.body));
  // the same numbers the sheet shows (keys only: other test files add units at the same time)
  assert.deepEqual(Object.keys(o.body.summary).sort(), Object.keys(s.body).sort());
  assert.deepEqual(Object.keys(o.body.tabs).sort(), Object.keys(tabs.body).sort());
  assert.ok(o.body.added.quarter >= o.body.added.month);
  assert.ok(o.body.latest.length <= 5 && o.body.rentEnding.length <= 5);
  for (const k of ["listRequests", "followups", "notActiveSheets", "rentEndingCount"]) assert.equal(typeof o.body[k], "number");
});
