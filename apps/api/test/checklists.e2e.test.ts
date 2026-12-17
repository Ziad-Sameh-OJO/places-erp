/**
 * client 2/12 «Checklist» on «مهامي النهارده» end-to-end: a person makes their own weekly list with a tick and a count,
 * ticks and counts this week; someone else gets 404 on every id of it (not even managers see it); a past week's entry
 * stays as «اللي فات» while this week starts from its own state. The API has no test clock, so the past week is
 * written straight into the database (the period boundaries themselves are the domain's tests).
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import type { ChecklistView } from "@places/contracts";
import { localDate, periodKey } from "@places/domain";
import { call, session } from "./helpers.ts";

const T = `CHK${Date.now().toString(36)}`;
let me: string, other: string, manager: string, listId: string, tickId: string, countId: string;

before(async () => {
  [me, other, manager] = await Promise.all(["mohamed.mohsen@places-egy.com", "anasharirah@places-egy.com", "ahmed.eslam@places-egy.com"].map((e) => session(e)));
});
after(async () => {
  await prisma.checklist.deleteMany({ where: { name: { startsWith: T } } }); // items and entries go with it (cascade)
  await prisma.$disconnect();
});

const mine = async (cookie: string) => ((await call("/me/checklists", { cookie })).body as ChecklistView[]).find((l) => l.id === listId);

test("a person makes a weekly list with a tick and a count", async () => {
  assert.equal((await call("/me/checklists", { method: "POST", cookie: me, body: { name: "", repeat: "week" } })).status, 400);
  const made = await call("/me/checklists", { method: "POST", cookie: me, body: { name: `${T} متابعة السيلز`, repeat: "week" } });
  assert.equal(made.status, 201);
  listId = (made.body as { id: string }).id;
  // a count needs its target
  assert.equal((await call(`/me/checklists/${listId}/items`, { method: "POST", cookie: me, body: { text: "مكالمات", kind: "count" } })).status, 400);
  tickId = (await call(`/me/checklists/${listId}/items`, { method: "POST", cookie: me, body: { text: "Broadcast", kind: "tick", time: "11:00" } })).body.id;
  countId = (await call(`/me/checklists/${listId}/items`, { method: "POST", cookie: me, body: { text: "مكالمة", kind: "count", target: 200 } })).body.id;
  const l = (await mine(me))!;
  assert.equal(l.period, periodKey("week", localDate(new Date())));
  assert.deepEqual(l.items.map((i) => [i.text, i.kind, i.target, i.time, i.done, i.count]), [["Broadcast", "tick", null, "11:00", false, 0], ["مكالمة", "count", 200, null, false, 0]]);
  assert.deepEqual(l.progress, { done: 0, total: 2, percent: 0 });
});

test("ticks and counts this week; reorder and rename", async () => {
  assert.equal((await call(`/me/checklists/${listId}/items/${tickId}/mark`, { method: "PUT", cookie: me, body: { done: true } })).status, 204);
  assert.equal((await call(`/me/checklists/${listId}/items/${countId}/mark`, { method: "PUT", cookie: me, body: { count: 120 } })).status, 204);
  let l = (await mine(me))!;
  assert.deepEqual(l.items.map((i) => [i.done, i.count]), [[true, 0], [false, 120]]);
  assert.deepEqual(l.progress, { done: 1, total: 2, percent: 50 });
  await call(`/me/checklists/${listId}/items/order`, { method: "PUT", cookie: me, body: { ids: [countId, tickId] } });
  await call(`/me/checklists/${listId}/items/${countId}`, { method: "PATCH", cookie: me, body: { text: "مكالمات", kind: "count", target: 200 } });
  l = (await mine(me))!;
  assert.deepEqual(l.items.map((i) => i.text), ["مكالمات", "Broadcast"]);
});

test("nobody else sees or touches my list: 404 on every id, managers too", async () => {
  for (const cookie of [other, manager]) {
    assert.equal(await mine(cookie), undefined);
    assert.equal((await call(`/me/checklists/${listId}`, { method: "PATCH", cookie, body: { name: "x", repeat: "day" } })).status, 404);
    assert.equal((await call(`/me/checklists/${listId}`, { method: "DELETE", cookie })).status, 404);
    assert.equal((await call(`/me/checklists/${listId}/items`, { method: "POST", cookie, body: { text: "x", kind: "tick" } })).status, 404);
    assert.equal((await call(`/me/checklists/${listId}/items/${tickId}/mark`, { method: "PUT", cookie, body: { done: false } })).status, 404);
    assert.equal((await call(`/me/checklists/${listId}/items/${tickId}`, { method: "DELETE", cookie })).status, 404);
  }
  assert.equal((await call("/me/checklists")).status, 401);
  const l = (await mine(me))!;
  assert.equal(l.items.length, 2);
  assert.equal(l.items.find((i) => i.id === tickId)?.done, true);
});

test("last week stays as «اللي فات»; this week has its own state", async () => {
  const lastWeek = periodKey("week", localDate(new Date(Date.now() - 7 * 86_400_000)));
  await prisma.checklistEntry.createMany({ data: [{ itemId: countId, periodKey: lastWeek, count: 180 }, { itemId: tickId, periodKey: lastWeek, done: true }] });
  const l = (await mine(me))!;
  assert.deepEqual(l.history, [{ period: lastWeek, done: 1, total: 2, counts: [{ text: "مكالمات", count: 180, target: 200 }] }]);
  assert.deepEqual(l.items.map((i) => [i.done, i.count]), [[false, 120], [true, 0]]); // this week: still 120, not last week's 180
  // a list with nothing this period starts clean
  const fresh = (await call("/me/checklists", { method: "POST", cookie: me, body: { name: `${T} الأسبوع`, repeat: "week" } })).body.id as string;
  const item = (await call(`/me/checklists/${fresh}/items`, { method: "POST", cookie: me, body: { text: "Farming", kind: "count", target: 50 } })).body.id as string;
  await prisma.checklistEntry.create({ data: { itemId: item, periodKey: lastWeek, count: 50 } });
  const f = ((await call("/me/checklists", { cookie: me })).body as ChecklistView[]).find((x) => x.id === fresh)!;
  assert.deepEqual(f.items.map((i) => i.count), [0]);
  assert.deepEqual(f.history.map((h) => [h.period, h.done]), [[lastWeek, 1]]);
});

test("deleting an item and archiving the list", async () => {
  assert.equal((await call(`/me/checklists/${listId}/items/${tickId}`, { method: "DELETE", cookie: me })).status, 204);
  assert.equal((await mine(me))!.items.length, 1);
  assert.equal((await call(`/me/checklists/${listId}`, { method: "DELETE", cookie: me })).status, 204);
  assert.equal(await mine(me), undefined);
});
