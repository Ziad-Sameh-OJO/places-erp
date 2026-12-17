/**
 * Client 17/12, the leads page's tiles and stage cards: «Qualified» counts and lists the leads at Interested · Showing ·
 * Meeting · Near to Close now; the «Not Interested» card counts and lists every such lead, those waiting in the Draft
 * Admin too. Mohamed Mamdouh (sales, own scope); other files make his leads too, so the counts are read against the DB at a quiet moment (docs/testing.md 7). Made-up leads, mobiles 0103333xxxx.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { call, session } from "./helpers.ts";

const stamp = String(Date.now());
const P = `E2E ${stamp} SC`;
let sales: string, empId: string;
const STAGES = ["FRESH", "INTERESTED", "VISIT", "MEETING", "NEAR_TO_CLOSE", "HOLD", "NOT_INTERESTED"] as const;

before(async () => {
  sales = await session("mohamed.mamdouh@places-egy.com");
  empId = (await prisma.employee.findFirstOrThrow({ where: { user: { email: "mohamed.mamdouh@places-egy.com" } }, select: { id: true } })).id;
});
after(async () => {
  await prisma.lead.deleteMany({ where: { name: { startsWith: P } } });
  await prisma.$disconnect();
});

type Summary = { qualified: number; stages: Record<string, number> };
const summary = async () => (await call("/leads/summary?kind=client", { cookie: sales })).body as Summary;
const listed = async (q: string) => ((await call(`/leads?pageSize=100&q=${encodeURIComponent(P)}&${q}`, { cookie: sales })).body as { items: { name: string }[] }).items.map((l) => l.name).sort();

test("«Qualified» = Interested · Showing · Meeting · Near to Close; «Not Interested» counts the Draft Admin's too", async () => {
  let n = 0;
  for (const stage of STAGES) {
    await prisma.lead.create({ data: {
      code: `L-SC${stamp}${++n}`, name: `${P} ${stage}`, phones: [`0103${stamp.slice(-6)}${n}`], area: "التجمع الخامس", type: "Rent", channel: "Facebook",
      assignedToId: empId, createdById: "e2e", stage, ...(stage === "NOT_INTERESTED" ? { draft: "admin" } : {}),
    } });
  }
  // the page's numbers = the DB's, read when nothing moved between two reads of the page
  const mine = { assignedToId: empId, archivedAt: null, kind: "CLIENT" as const };
  for (let i = 0; ; i++) {
    const a = await summary();
    const [qualified, notInterested] = await Promise.all([
      prisma.lead.count({ where: { ...mine, draft: null, stage: { in: ["INTERESTED", "VISIT", "MEETING", "NEAR_TO_CLOSE"] } } }),
      prisma.lead.count({ where: { ...mine, stage: "NOT_INTERESTED" } }),
    ]);
    const b = await summary();
    if (JSON.stringify(a) !== JSON.stringify(b) && i < 5) continue;
    assert.equal(b.qualified, qualified, "Qualified = the four stages, nothing else");
    assert.equal(b.stages["Not Interested"] ?? 0, notInterested, "with the one waiting in the Draft Admin");
    assert.ok(notInterested >= 1);
    break;
  }
  // pressing them lists the same leads
  assert.deepEqual(await listed("stageGroup=qualified"), [`${P} INTERESTED`, `${P} MEETING`, `${P} NEAR_TO_CLOSE`, `${P} VISIT`]);
  assert.deepEqual(await listed("stage=Not Interested"), [`${P} NOT_INTERESTED`]);
  // Interested alone: not Showing or Meeting
  assert.deepEqual(await listed("stage=Interested"), [`${P} INTERESTED`]);
  // a group the API doesn't know is refused
  assert.equal((await call("/leads?stageGroup=everything", { cookie: sales })).status, 400);
});
