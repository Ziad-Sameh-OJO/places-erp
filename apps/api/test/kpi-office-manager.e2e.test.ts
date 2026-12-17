/**
 * Client 17/12: «Add KPIs» is the Super Admin's and the Office Manager's (Nancy): she makes a card for anyone in the
 * system from «كل الشركة» and fills its items; a salesperson can't. The card is removed after.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { call, session } from "./helpers.ts";

let nancy: string, sales: string, made: string | null = null;
before(async () => {
  [nancy, sales] = await Promise.all(["nancy.eslam@places-egy.com", "mohamed.mohsen@places-egy.com"].map((e) => session(e)));
});
after(async () => {
  if (made) { await prisma.kpiItem.deleteMany({ where: { cardId: made } }); await prisma.kpiCard.deleteMany({ where: { id: made } }); }
  await prisma.$disconnect();
});

test("Nancy makes a KPI card for someone without one and sets its items; a salesperson gets 403", async () => {
  const company = await call("/kpis/company", { cookie: nancy });
  assert.equal(company.status, 200, JSON.stringify(company.body));
  const who = company.body.noCard[0];
  assert.ok(who, "someone without a card this quarter");
  assert.equal((await call("/kpis/cards", { method: "POST", cookie: sales, body: { employeeId: who.id } })).status, 403);
  const r = await call("/kpis/cards", { method: "POST", cookie: nancy, body: { employeeId: who.id } });
  assert.ok([200, 201].includes(r.status), JSON.stringify(r.body));
  made = r.body.id;
  const saved = await call(`/kpis/cards/${made}/items`, { method: "PUT", cookie: nancy, body: { items: [{ title: "التزام", weight: 100, method: "manual", goal: 100 }] } });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.items.length, 1);
  assert.equal((await call("/kpis/company", { cookie: nancy })).body.noCard.some((p: { id: string }) => p.id === who.id), false);
});
