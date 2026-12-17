// client 14/12 · the official holidays: the Office Manager edits the name, the first day and the number of days;
// new dates send the notices again; an employee without the right can't.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { call, session } from "./helpers.ts";

const label = `E2E ${Date.now()} إجازة`;
let nancy: string, sales: string, id: string;

before(async () => {
  [nancy, sales] = await Promise.all(["nancy.eslam@places-egy.com", "mohamed.mohsen@places-egy.com"].map((e) => session(e)));
});

after(async () => {
  const ids = (await prisma.holiday.findMany({ where: { label: { startsWith: "E2E " } }, select: { id: true } })).map((h) => h.id);
  await prisma.auditLog.deleteMany({ where: { entity: "Holiday", entityId: { in: ids } } });
  await prisma.holiday.deleteMany({ where: { id: { in: ids } } });
  await prisma.$disconnect();
});

test("the Office Manager adds a holiday and edits its name, day and days; the notices go again", async () => {
  const r = await call("/settings/holidays", { method: "POST", cookie: nancy, body: { from: "2099-04-01", to: "2099-04-01", label } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  id = r.body.id;
  await prisma.holiday.update({ where: { id }, data: { weekAlarmAt: new Date(), dayAlarmAt: new Date() } });
  const u = await call(`/settings/holidays/${id}`, { method: "PUT", cookie: nancy, body: { from: "2099-04-05", to: "2099-04-07", label: `${label} ٢` } });
  assert.equal(u.status, 200, JSON.stringify(u.body));
  const h = await prisma.holiday.findUniqueOrThrow({ where: { id } });
  assert.equal(h.label, `${label} ٢`);
  assert.equal(h.to.toISOString().slice(0, 10), "2099-04-07");
  assert.equal(h.weekAlarmAt, null); // moved → the notices go again before the new date
  assert.equal(h.dayAlarmAt, null);
  assert.equal(await prisma.auditLog.count({ where: { entity: "Holiday", entityId: id, action: "update" } }), 1);
  const list = (await call("/settings/holidays", { cookie: sales })).body as { id: string; alarm: { week: string | null } }[];
  assert.equal(list.find((x) => x.id === id)?.alarm.week, null);
});

test("a salesperson can't edit it", async () => {
  const u = await call(`/settings/holidays/${id}`, { method: "PUT", cookie: sales, body: { from: "2099-04-05", to: "2099-04-05", label } });
  assert.equal(u.status, 403);
});
