/**
 * Client 17/12 on «ليد جديد»: a broker's company stays out of the Companies sheet and the lead says whose the mobile is;
 * the company category «Waiting to know»; the budget as the total or per m². Hadeer (Telesales, keeps her own leads).
 * Made-up leads and companies, mobiles 0104444xxxx.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { call, session } from "./helpers.ts";

const stamp = String(Date.now());
const P = `E2E ${stamp} BB`;
let hadeer: string;
let n = 0;
const phone = () => `0104${stamp.slice(-6)}${++n}`;
const ids: string[] = [];

before(async () => { hadeer = await session("hadertarek@places-egy.com"); });
after(async () => {
  await prisma.auditLog.deleteMany({ where: { entityId: { in: ids } } });
  await prisma.leadActivity.deleteMany({ where: { leadId: { in: ids } } });
  await prisma.leadArrival.deleteMany({ where: { leadId: { in: ids } } });
  await prisma.lead.deleteMany({ where: { id: { in: ids } } });
  await prisma.company.deleteMany({ where: { name: { startsWith: P } } });
  await prisma.$disconnect();
});

const create = async (body: object) => {
  const r = await call("/leads", { method: "POST", cookie: hadeer, body: { area: "التجمع الخامس", type: "Rent", channel: "Facebook", keep: true, ...body } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  ids.push(r.body.id);
  return r.body.id as string;
};

test("a broker's company stays out of the Companies sheet; whose the mobile is goes with the lead", async () => {
  const id = await create({ kind: "broker", name: `${P} بروكر`, company: `${P} وساطة`, companyCategory: "real estate", phones: [phone()], phoneOwner: "client" });
  assert.equal(await prisma.company.count({ where: { name: `${P} وساطة` } }), 0);
  const l = (await call(`/leads/${id}`, { cookie: hadeer })).body as { company: string | null; phoneOwner: string | null; kind: string };
  assert.deepEqual([l.kind, l.company, l.phoneOwner], ["broker", `${P} وساطة`, "client"]);
  // a client's lead with a new company still goes into the sheet
  await create({ kind: "client", name: `${P} عميل`, company: `${P} شركة`, phones: [phone()], phoneOwner: "broker" });
  const c = await prisma.company.findFirst({ where: { name: `${P} شركة` } });
  assert.ok(c, "the client company is in the sheet");
  assert.equal((await prisma.lead.findFirstOrThrow({ where: { name: `${P} عميل` } })).phoneOwner, null, "only a broker's lead says whose");
});

test("the category «Waiting to know» is taken; a category off the list is still 400", async () => {
  await create({ kind: "client", name: `${P} مش معروف`, company: `${P} مجهولة`, companyCategory: "Waiting to know", phones: [phone()] });
  assert.equal((await prisma.company.findFirstOrThrow({ where: { name: `${P} مجهولة` } })).category, "Waiting to know");
  const bad = await call("/leads", { method: "POST", cookie: hadeer, body: { kind: "client", name: `${P} غلط`, company: `${P} غلط`, companyCategory: "مش موجودة", phones: [phone()], area: "التجمع الخامس", type: "Rent", channel: "Facebook", keep: true } });
  assert.equal(bad.status, 400);
});

test("the budget per m² or the total; an edit keeps it; the list shows which", async () => {
  const id = await create({ kind: "client", name: `${P} متر`, phones: [phone()], space: 200, budget: "1000", budgetUnit: "sqm" });
  const read = async () => (await call(`/leads/${id}`, { cookie: hadeer })).body as { budget: string; budgetUnit: string | null };
  assert.deepEqual([(await read()).budget, (await read()).budgetUnit], ["1000.00", "sqm"]);
  const row = ((await call(`/leads?q=${encodeURIComponent(`${P} متر`)}`, { cookie: hadeer })).body as { items: { budgetUnit: string | null }[] }).items[0];
  assert.equal(row?.budgetUnit, "sqm");
  // an edit that sends the total says so; one with no budget clears both
  assert.equal((await call(`/leads/${id}`, { method: "PUT", cookie: hadeer, body: { kind: "client", name: `${P} متر`, phones: [`0104${stamp.slice(-6)}${n}`], area: "التجمع الخامس", type: "Rent", budget: "200000", budgetUnit: "total" } })).status, 200);
  assert.deepEqual([(await read()).budget, (await read()).budgetUnit], ["200000.00", null]);
  assert.equal((await call("/leads", { method: "POST", cookie: hadeer, body: { kind: "client", name: `${P} x`, phones: [phone()], area: "التجمع الخامس", type: "Rent", channel: "Facebook", budgetUnit: "yard" } })).status, 400);
});
