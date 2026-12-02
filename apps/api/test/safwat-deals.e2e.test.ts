/**
 * M-01 · «Safwat Deals» (client 2/12): the owner's own deals, recorded under a salesperson without the client's mobile.
 * Only that channel goes without a mobile; its leads have their own tab and stay normal leads in the usual scope.
 * Mohamed Mohsen (sales, team D) enters it for himself; a salesperson of Mahmoud Ali's team mustn't see it.
 */
import { before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { call, cleanup, mark, session } from "./helpers.ts";

const stamp = String(Date.now());
mark(stamp);
const NAME = `E2E Safwat ${stamp}`;
const ids: string[] = [];
let mohsen: string, other: string, ops: string;

before(async () => {
  const otherEmail = (await prisma.employee.findFirstOrThrow({
    where: { teamLeader: { user: { email: "mahmoud.ali@places.com" } } }, select: { user: { select: { email: true } } },
  })).user.email;
  [mohsen, other, ops] = await Promise.all(["m.mohsen@places.com", otherEmail, "heba.salah@places.com"].map((e) => session(e)));
});
cleanup(async () => {
  await prisma.lead.deleteMany({ where: { id: { in: ids } } });
  await prisma.$disconnect();
});

const lead = (channel: string, extra: object = {}) =>
  ({ name: NAME, phones: [], area: "التجمع الخامس", type: "Rent", channel, ...extra });

test("a «Safwat Deals» lead saves without a mobile; any other channel still needs one", async () => {
  const ok = await call("/leads", { method: "POST", cookie: mohsen, body: lead("Safwat Deals") });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  ids.push(ok.body.id);
  const noKey = await call("/leads", { method: "POST", cookie: mohsen, body: { name: NAME, area: "التجمع الخامس", type: "Rent", channel: "Safwat Deals" } });
  assert.equal(noKey.status, 201, JSON.stringify(noKey.body)); // no «phones» at all is the same
  ids.push(noKey.body.id);

  const refused = await call("/leads", { method: "POST", cookie: mohsen, body: lead("Facebook") });
  assert.equal(refused.status, 400);
  assert.match(JSON.stringify(refused.body), /اكتب رقم موبايل/);

  // the edit: the mobile can be cleared on a «Safwat Deals» lead only
  const facebook = await call("/leads", { method: "POST", cookie: mohsen, body: lead("Facebook", { phones: [`0128${stamp.slice(-7)}`] }) });
  assert.equal(facebook.status, 201, JSON.stringify(facebook.body));
  ids.push(facebook.body.id);
  assert.equal((await call(`/leads/${facebook.body.id}`, { method: "PUT", cookie: mohsen, body: { name: NAME, phones: [] } })).status, 400);
  const edited = await call(`/leads/${ok.body.id}`, { method: "PUT", cookie: mohsen, body: { name: NAME, phones: [], note: "صفوت" } });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  assert.deepEqual(edited.body.phones, []);
});

test("the «Safwat Deals» tab: its leads and count; they stay in «الليدز» in the usual scope", async () => {
  const q = `q=${encodeURIComponent(NAME)}`;
  const list = async (cookie: string, extra = "") => (await call(`/leads?${q}&pageSize=50${extra}`, { cookie })).body.items.map((l: { id: string }) => l.id).sort();
  const safwat = [ids[0], ids[1]].sort();

  assert.deepEqual(await list(mohsen, "&channel=Safwat%20Deals"), safwat);
  assert.deepEqual(await list(mohsen, "&kind=client"), [...ids].sort()); // also in the main list
  assert.deepEqual((await call(`/leads/tabs?${q}`, { cookie: mohsen })).body, { client: 3, broker: 0, safwat: 2 });
  assert.equal((await call(`/leads/tabs?${q}&channel=Facebook`, { cookie: mohsen })).body.safwat, 0);
  // the tab's tiles are that channel's leads only, not the whole list's (client 2/12)
  const tiles = async (extra: string) => (await call(`/leads/summary?kind=client${extra}`, { cookie: ops })).body as { total: number };
  const [all, saf] = [await tiles(""), await tiles("&channel=Safwat%20Deals")];
  assert.equal(saf.total, await prisma.lead.count({ where: { channel: "Safwat Deals", archivedAt: null, draft: null } }));
  assert.ok(saf.total >= 2 && saf.total < all.total);

  assert.deepEqual(await list(ops, "&channel=Safwat%20Deals"), safwat); // Operations: everyone's
  assert.deepEqual(await list(other, "&channel=Safwat%20Deals"), []); // another team's salesperson: not his
  assert.equal((await call(`/leads/${ids[0]}`, { cookie: other })).status, 404);

  // the drawer and the export don't trip on a lead with no mobile
  const detail = await call(`/leads/${ids[0]}`, { cookie: mohsen });
  assert.equal(detail.status, 200);
  assert.deepEqual(detail.body.phones, []);
  assert.equal((await call(`/leads/export?${q}`, { cookie: ops })).status, 200);
});
