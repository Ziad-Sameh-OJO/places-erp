/**
 * Client 2/12 «الدان ديل معناه إنه بقى كلاينت» (M-01): Omar Gamal registers a deal on his lead; the lead goes to Done Deal
 * and leaves the leads page (list, search, tabs, «All leads», the stages, the board's cards, «إجمالي الليدز في الشركة»)
 * but still opens by its id, its client is on «العملاء والملاك», and the dashboard's Done Deals and funnel still count it.
 * Mohamed Mohsen, another salesperson, never sees it.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import type { AhmedDashboard, LeadBoard, LeadSummary, LeadTabCounts } from "@places/contracts";
import { call, session } from "./helpers.ts";
import { cleanFinance } from "./finance-helpers.ts";

const stamp = String(Date.now());
const C = `E2E ${stamp} DDC`;
let omar: string, mohsen: string, ahmed: string;
let leadId: string, unitId: string;

before(async () => {
  [omar, mohsen, ahmed] = await Promise.all(["omar.gamal@places-egy.com", "mohamed.mohsen@places-egy.com", "ahmed.eslam@places-egy.com"].map((e) => session(e)));
  const omarId = (await prisma.employee.findFirstOrThrow({ where: { user: { email: "omar.gamal@places-egy.com" } } })).id;
  const agentId = (await prisma.employee.findFirstOrThrow({ where: { user: { email: "ahmed.ali@places-egy.com" } } })).id;
  leadId = (await prisma.lead.create({ data: {
    code: `L-DDC${stamp}`, name: `${C} عميل`, phones: [`0106${stamp.slice(-8)}`], area: "التجمع الخامس", type: "Rent", channel: "Facebook",
    assignedToId: omarId, assignedAt: new Date(), touched: true, createdById: "e2e", stage: "NEAR_TO_CLOSE", qualified: true, createdAt: OLD,
  } })).id;
  unitId = (await prisma.unit.create({ data: {
    code: `U-DDC${stamp}`, type: "Rent", project: `${C} مشروع`, area: "التجمع الخامس", space: 300, condition: "Finished", pdfStatus: "confirmed", agentId,
  } })).id;
});

after(async () => {
  const deals = (await prisma.deal.findMany({ where: { company: { startsWith: C } }, select: { id: true } })).map((d) => d.id);
  await prisma.auditLog.deleteMany({ where: { entityId: { in: [...deals, leadId] } } });
  await prisma.deal.deleteMany({ where: { id: { in: deals } } });
  await cleanFinance(C, new Date(0));
  await prisma.notification.deleteMany({ where: { text: { contains: C } } });
  const files = (await prisma.lead.findMany({ where: { id: leadId, clientId: { not: null } }, select: { clientId: true } })).map((l) => l.clientId!);
  await prisma.lead.deleteMany({ where: { id: leadId } });
  const empty = (await prisma.client.findMany({ where: { id: { in: files }, leads: { none: {} }, units: { none: {} } }, select: { id: true } })).map((c) => c.id);
  await prisma.auditLog.deleteMany({ where: { entity: "Client", entityId: { in: empty } } });
  await prisma.client.deleteMany({ where: { id: { in: empty } } });
  await prisma.unit.deleteMany({ where: { id: unitId } });
  await prisma.$disconnect();
});

const get = async <T>(path: string, cookie: string): Promise<T> => {
  const r = await call(path, { cookie });
  assert.equal(r.status, 200, `${path} ${JSON.stringify(r.body)}`);
  return r.body as T;
};
const q = () => `q=${encodeURIComponent(C)}`;
const listed = async (cookie: string) => (await get<{ items: { id: string }[] }>(`/leads?${q()}`, cookie)).items.some((l) => l.id === leadId);
const onBoard = async () => (await get<LeadBoard>(`/leads/board?${q()}`, omar)).lanes.some((l) => l.items.some((x) => x.id === leadId));
const OLD_DAY = "2020-02-13", OLD = new Date(`${OLD_DAY}T10:00:00Z`);
// the «All leads» tile of the quarter the lead came in: a quarter no other file touches
const Q1_2020 = "year=2020&quarter=1";
const doneDealRow = (d: AhmedDashboard) => d.funnels.rent.steps.find((s) => s.stage === "Done Deal")!.count;

test("a Done Deal lead leaves the leads page, keeps its page, joins the clients; the results still count it", async () => {
  // before: on his list, his search, the board, the tab and the tiles; nobody else's
  assert.equal(await listed(omar), true);
  assert.equal(await listed(mohsen), false);
  assert.equal(await onBoard(), true);
  const tabs0 = await get<LeadTabCounts>(`/leads/tabs?${q()}`, omar);
  assert.equal(tabs0.client, 1);
  const sum0 = await get<LeadSummary>(`/leads/summary?${Q1_2020}`, omar);

  const r = await call("/deals", { method: "POST", cookie: omar, body: { leadId, unitId, space: 300, type: "Rent", commissionOwner: "10000", commissionClient: "0", withMe: [] } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal((await prisma.lead.findUniqueOrThrow({ where: { id: leadId } })).stage, "DONE_DEAL");

  // off the list, the search, the board's cards, the tab's count, «All leads» and the stages strip
  assert.equal(await listed(omar), false);
  assert.equal((await get<{ items: unknown[] }>(`/leads?${q()}&stage=${encodeURIComponent("Done Deal")}`, omar)).items.length, 0);
  assert.equal(await onBoard(), false);
  assert.equal((await get<LeadTabCounts>(`/leads/tabs?${q()}`, omar)).client, 0);
  const sum1 = await get<LeadSummary>(`/leads/summary?${Q1_2020}`, omar);
  assert.equal(sum1.total, sum0.total - 1);
  assert.equal(sum1.stages["Done Deal"] ?? 0, 0);
  // the record stays and opens by its link
  const page = await call(`/leads/${leadId}`, { cookie: omar });
  assert.equal(page.status, 200);
  assert.equal(page.body.stage, "Done Deal");
  // its client is on «العملاء والملاك»
  const clients = await get<{ items: { name: string }[] }>(`/clients?${q()}`, omar);
  assert.ok(clients.items.some((c) => c.name === `${C} عميل`), JSON.stringify(clients.items));
  // the Done Deals and the funnel's Done Deal row still count it: moved to a day of their own, so the other test files
  // running on the same database meanwhile don't change the numbers
  await prisma.deal.update({ where: { id: r.body.id }, data: { closedAt: OLD } });
  const d = await get<AhmedDashboard>(`/dashboard/ahmed?period=range&from=${OLD_DAY}&to=${OLD_DAY}`, ahmed);
  assert.equal(d.strip.doneDeals.now, 1);
  assert.equal(d.strip.doneDeals.rent, 1);
  assert.equal(doneDealRow(d), 1);
  assert.equal(d.funnels.rent.total, 1);
  // «إجمالي الليدز في الشركة» leaves the Done Deal leads out. Other test files write leads meanwhile, so measure our own
  // lead's effect: back in Near to Close vs Done Deal, two reads back to back, retried until nothing else fell between
  const company = async () => (await get<AhmedDashboard>(`/dashboard/ahmed?period=range&from=${OLD_DAY}&to=${OLD_DAY}`, ahmed)).strip.company!.leads.total;
  let diff = 0;
  try {
    for (let i = 0; i < 20 && diff !== 1; i++) {
      if (i) await new Promise((r) => setTimeout(r, 150 * i)); // the other files' leads settle; read again
      const closed = await company();
      await prisma.lead.update({ where: { id: leadId }, data: { stage: "NEAR_TO_CLOSE" } });
      const open = await company();
      await prisma.lead.update({ where: { id: leadId }, data: { stage: "DONE_DEAL" } });
      diff = open - closed;
    }
  } finally {
    await prisma.lead.update({ where: { id: leadId }, data: { stage: "DONE_DEAL" } });
  }
  assert.equal(diff, 1, "counted while open, not once it's a Done Deal");
});
