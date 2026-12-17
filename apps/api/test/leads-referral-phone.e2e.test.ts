/**
 * Client 17/12 on «ليد جديد»: the «Referral» channel asks who referred the client (required, and only with it); a
 * mobile goes as typed — any length, any symbol — and a plain one is still cleaned for the duplicate check. Hadeer
 * (Telesales, keeps her leads). Made-up leads.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { call, session } from "./helpers.ts";

const stamp = String(Date.now());
const P = `E2E ${stamp} RP`;
let hadeer: string;
const ids: string[] = [];

before(async () => { hadeer = await session("hadertarek@places-egy.com"); });
after(async () => {
  await prisma.auditLog.deleteMany({ where: { entityId: { in: ids } } });
  await prisma.leadActivity.deleteMany({ where: { leadId: { in: ids } } });
  await prisma.leadArrival.deleteMany({ where: { leadId: { in: ids } } });
  await prisma.lead.deleteMany({ where: { id: { in: ids } } });
  await prisma.$disconnect();
});

const post = (body: object) => call("/leads", { method: "POST", cookie: hadeer, body: { kind: "client", area: "التجمع الخامس", type: "Rent", channel: "Facebook", keep: true, ...body } });
const made = async (body: object) => {
  const r = await post(body);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  ids.push(r.body.id);
  return (await call(`/leads/${r.body.id}`, { cookie: hadeer })).body as { phones: string[]; referrerName: string | null };
};

test("«Referral» needs who referred the client; another channel doesn't keep one", async () => {
  const no = await post({ name: `${P} ريفرال`, phones: [`0106${stamp.slice(-7)}1`], channel: "Referral" });
  assert.equal(no.status, 400);
  assert.match(JSON.stringify(no.body), /اكتب اسم الـ Referral/);
  assert.equal((await made({ name: `${P} ريفرال`, phones: [`0106${stamp.slice(-7)}1`], channel: "Referral", referrerName: "أ. سامي" })).referrerName, "أ. سامي");
  // a channel that has types in the settings: its type still goes in with the lead (the Referral line sits next to it)
  const types = ((await call("/settings", { cookie: hadeer })).body.channelTypes ?? {}) as Record<string, { value: string; active: boolean }[]>;
  const [channel, list] = Object.entries(types).find(([, l]) => l.some((x) => x.active)) ?? ["Facebook", []];
  const type = list.find((x) => x.active)?.value;
  const fb = await made({ name: `${P} فيسبوك`, phones: [`0106${stamp.slice(-7)}2`], channel, referrerName: "مش لازم", ...(type ? { channelType: type } : {}) });
  assert.equal(fb.referrerName, null);
  if (type) assert.equal((await prisma.lead.findFirstOrThrow({ where: { name: `${P} فيسبوك` } })).channelType, type);
});

test("a mobile goes as typed: from abroad, with symbols, any length; a plain one is cleaned", async () => {
  const d = stamp.slice(-6);
  assert.deepEqual((await made({ name: `${P} برة`, phones: [`+44 (20) 79${d}`] })).phones, [`442079${d}`]);
  assert.deepEqual((await made({ name: `${P} داخلي`, phones: [`ext. ${d}#12`] })).phones, [`ext. ${d}#12`]);
  assert.deepEqual((await made({ name: `${P} مصري`, phones: [`+20 106-${d.slice(0, 3)}-${d.slice(3)}9`] })).phones, [`0106${d}9`]);
  // the same mobile typed another way is still the same client (Q7)
  assert.equal((await post({ name: `${P} مكرر`, phones: [`0106 ${d} 9`] })).status, 409);
  assert.equal((await post({ name: `${P} طويل`, phones: ["1".repeat(41)] })).status, 400);
});
