/**
 * Client 14/12 (Ahmed Ashraf): «صرف مكافأة» is a payment voucher out of a safe to one employee, with what it was for,
 * booked against «مكافآت وحوافز» (52); «المكافآت» lists the year's rewards by employee and kind, filtered either way.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { call, session } from "./helpers.ts";
import { balance, cents, chart, cleanFinance, find, fresh, runPrefix } from "./finance-helpers.ts";

const START = new Date();
const P = runPrefix("rewards");
const year = Number(new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" }).slice(0, 4));
let ahmed: string, sales: string;
let a: { userId: string; id: string }, b: { userId: string; id: string }, safe: { id: string };

before(async () => {
  [ahmed, sales] = await Promise.all(["ahmed.ashraf@places.com", "m.mohsen@places.com"].map((e) => session(e)));
  const person = async (n: string) => {
    const u = await prisma.user.create({ data: { email: `e2e-rw-${n}-${START.getTime()}@rewards.test`, status: "ACTIVE", employee: { create: { name: `${P} ${n}`, jobTitle: "Sales", department: "Sales", salary: 0 } } }, include: { employee: true } });
    return { userId: u.id, id: u.employee!.id };
  };
  [a, b] = [await person("a"), await person("b")];
  safe = await fresh(ahmed, P, "111", "خزينة", "50000");
});
after(async () => {
  await cleanFinance(P, START);
  await prisma.employee.deleteMany({ where: { id: { in: [a.id, b.id] } } });
  await prisma.user.deleteMany({ where: { id: { in: [a.userId, b.userId] } } });
  await prisma.$disconnect();
});

const reward = (body: Record<string, unknown>, cookie = ahmed) => call("/finance/moves", { method: "POST", cookie, body: { kind: "reward", fromId: safe.id, memo: `${P} مكافأة`, ...body } });

test("«صرف مكافأة»: out of the safe to the employee, against «مكافآت وحوافز»; it needs the employee and the kind", async () => {
  assert.equal((await reward({ partyId: a.userId, rewardKind: "bonus", amount: "1000" }, sales)).status, 403);
  assert.equal((await reward({ partyId: a.userId, amount: "1000" })).status, 400); // no kind
  assert.equal((await reward({ rewardKind: "bonus", amount: "1000" })).status, 400); // no employee
  assert.equal((await reward({ partyId: a.userId, rewardKind: "bonus", amount: "60000" })).status, 400); // more than the safe holds
  const r = await reward({ partyId: a.userId, rewardKind: "bonus", amount: "3000" });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(await balance(ahmed, safe.id), cents("47000"));
  const line = find(await chart(ahmed), "52")!.children.find((x) => x.name === "مكافآت وحوافز");
  assert.ok(line, "the rewards line is opened under 52");
  const m = await prisma.treasuryMove.findUniqueOrThrow({ where: { id: r.body.move.id } });
  assert.deepEqual([m.kind, m.rewardKind, m.partyId, m.party], ["reward", "bonus", a.userId, `${P} a`]);
  assert.equal((await reward({ partyId: a.userId, rewardKind: "ideal", amount: "2000" })).status, 201);
  assert.equal((await reward({ partyId: b.userId, rewardKind: "gift", amount: "500" })).status, 201);
});

test("«المكافآت»: each employee's year by kind, filtered by employee and by kind", async () => {
  assert.equal((await call("/finance/rewards", { cookie: sales })).status, 403);
  const all = await call(`/finance/rewards?year=${year}`, { cookie: ahmed });
  assert.equal(all.status, 200, JSON.stringify(all.body));
  const pa = all.body.people.find((p: { userId: string }) => p.userId === a.userId);
  assert.deepEqual([pa.total, pa.byKind.bonus, pa.byKind.ideal], ["5000.00", "3000.00", "2000.00"]);
  const onlyA = (await call(`/finance/rewards?year=${year}&userId=${a.userId}`, { cookie: ahmed })).body;
  assert.deepEqual([onlyA.people.length, onlyA.items.length, onlyA.total], [1, 2, "5000.00"]);
  const gifts = (await call(`/finance/rewards?year=${year}&kind=gift`, { cookie: ahmed })).body;
  const mine = gifts.items.filter((x: { userId: string }) => [a.userId, b.userId].includes(x.userId));
  assert.deepEqual(mine.map((x: { userId: string; amount: string }) => [x.userId, x.amount]), [[b.userId, "500.00"]]);
  assert.equal((await call(`/finance/rewards?year=${year - 1}&userId=${a.userId}`, { cookie: ahmed })).body.items.length, 0);
});
