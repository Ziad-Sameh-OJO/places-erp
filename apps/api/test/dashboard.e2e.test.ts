/**
 * 14.1–14.3 · the dashboards end-to-end (client 29/11: Ahmed Islam and Safwat get the same one): both open on it, a
 * salesperson on «مهامي النهارده» with the smaller dashboard of his role; the owners' dashboard and a person's
 * performance are refused to a salesperson; the period picked moves the collected money, the inventory and the
 * collections table; marketing types the ads per channel and the dashboard adds them up.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { Prisma, prisma } from "@places/db";
import type { AdCountRow, AhmedDashboard, DashboardLayoutView, MyDashboard, MyDashLayout, PersonPerformance } from "@places/contracts";
import { DASH_CARDS, STRIP_TILES } from "@places/domain";
import { call, mark, session } from "./helpers.ts";

const T = `DSH${Date.now().toString(36)}`;
const SALES = "anasharirah@places-egy.com", MARKETING = "rahma.hassan@places-egy.com";
const CHANNEL = `E2E ${T}`;
let ahmed: string, safwat: string, sales: string, marketing: string, salesEmployeeId: string, leadId: string, unitId: string, dealId: string, contractId: string;
const blockLeads: string[] = [];
const cairoDay = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(d);

before(async () => {
  mark(T);
  [ahmed, safwat, sales, marketing] = await Promise.all(["ahmed.eslam@places-egy.com", "mohamed.safwat@places-egy.com", SALES, MARKETING].map((e) => session(e)));
  const emp = await prisma.employee.findFirstOrThrow({ where: { user: { email: SALES } }, select: { id: true } });
  salesEmployeeId = emp.id;
  const admin = await prisma.user.findUniqueOrThrow({ where: { email: "ahmed.eslam@places-egy.com" } });
  leadId = (await prisma.lead.create({ data: { code: `L-${T}`, name: `${T} عميل`, phones: [], area: "التجمع", type: "Rent", channel: "Facebook", stage: "INTERESTED", qualified: true, assignedToId: emp.id, assignedAt: new Date(), createdById: admin.id } })).id;
  // a unit added and rented today on a 600 m² deal, its contract: one installment part paid today, one overdue since 2020
  unitId = (await prisma.unit.create({ data: { code: `U-${T}`, type: "Rent", project: `مشروع ${T}`, area: "التجمع الخامس", space: 600, condition: "Finished" } })).id;
  dealId = (await prisma.deal.create({ data: {
    code: `D-${T}`, unitId, type: "Rent", space: 600, location: "التجمع", company: `${T} شركة`, source: "Facebook", status: "APPROVED", commissionOwner: "10000", commissionClient: "10000", closedAt: new Date(), createdById: admin.id,
  } })).id;
  await prisma.unitLock.create({ data: { unitId, dealId, type: "Rent", status: "locked", lockedAt: new Date() } });
  const today = cairoDay();
  const c = await prisma.contract.create({ data: {
    code: `C-${T}`, dealId, startsOn: new Date(`${today}T00:00:00Z`), endsOn: new Date(Date.now() + 365 * 86_400_000), value: "120000", createdById: admin.id,
    installments: { create: [{ dueOn: new Date(`${today}T00:00:00Z`), amount: "10000", paid: "4000" }, { dueOn: new Date("2020-01-10T00:00:00Z"), amount: "5000" }] },
  }, select: { id: true, installments: { select: { id: true, paid: true } } } });
  contractId = c.id;
  await prisma.installmentPayment.create({ data: { installmentId: c.installments.find((i) => Number(i.paid) > 0)!.id, amount: "4000", paidOn: new Date(`${today}T00:00:00Z`), createdById: admin.id } });
});

after(async () => {
  await prisma.contract.deleteMany({ where: { id: contractId } }); // its installments and payments go with it
  await prisma.unitLock.deleteMany({ where: { unitId } });
  await prisma.deal.deleteMany({ where: { id: dealId } });
  await prisma.unit.deleteMany({ where: { id: unitId } });
  await prisma.lead.deleteMany({ where: { id: leadId } });
  await prisma.adCount.deleteMany({ where: { channel: CHANNEL } });
  if (blockLeads.length) {
    await prisma.auditLog.deleteMany({ where: { entity: "Lead", entityId: { in: blockLeads } } });
    await prisma.lead.deleteMany({ where: { id: { in: blockLeads } } });
  }
  await prisma.$disconnect();
});

const get = async <T>(path: string, cookie: string) => {
  const r = await call(path, { cookie });
  assert.equal(r.status, 200, `${path} → ${r.status}`);
  return r.body as T;
};

test("14.1 · client 29/11: Ahmed and Safwat open on the same dashboard; a salesperson stays on «مهامي النهارده»", async () => {
  assert.deepEqual(await get<DashboardLayoutView>("/dashboard/layout", ahmed), { layout: "ahmed", landing: "/dashboard" });
  assert.deepEqual(await get<DashboardLayoutView>("/dashboard/layout", safwat), { layout: "ahmed", landing: "/dashboard" });
  assert.deepEqual(await get<DashboardLayoutView>("/dashboard/layout", sales), { layout: "role", landing: "/" });
  const [a, s] = await Promise.all([get<AhmedDashboard>("/dashboard/ahmed", ahmed), get<AhmedDashboard>("/dashboard/ahmed", safwat)]);
  assert.deepEqual(Object.keys(s).sort(), Object.keys(a).sort());
  assert.deepEqual(Object.keys(s.strip).sort(), Object.keys(a.strip).sort());
  assert.deepEqual(s.attention.map((x) => x.key), a.attention.map((x) => x.key));
});

test("14.1 · the owners' dashboard and a person's performance are refused to a salesperson", async () => {
  assert.equal((await call("/dashboard/ahmed", { cookie: sales })).status, 403);
  assert.equal((await call(`/dashboard/people/${salesEmployeeId}`, { cookie: sales })).status, 403);
  assert.equal((await call("/dashboard/ahmed")).status, 401);
  assert.equal((await call("/dashboard/company", { cookie: ahmed })).status, 404); // Safwat's old page is gone
});

test("14.2 · a click on a person: his week, month and quarter", async () => {
  const p = await get<PersonPerformance>(`/dashboard/people/${salesEmployeeId}`, safwat);
  assert.equal(p.employeeId, salesEmployeeId);
  assert.deepEqual(p.periods.map((x) => x.key), ["week", "month", "quarter"]);
  assert.equal(p.periods[0]!.target?.goal, ""); // a week has no target of its own
  assert.equal((await call("/dashboard/people/nobody", { cookie: ahmed })).status, 404);
});

test("14.1 · the role's dashboard: the salesperson's own lead and target", async () => {
  const d = await get<MyDashboard>("/dashboard/mine", sales);
  assert.ok(d.today.leads >= 1);
  assert.ok(d.stages.find((s) => s.stage === "Interested")!.count >= 1);
  assert.ok(d.targets); // a salesperson has his month and quarter
  const admin = await get<MyDashboard>("/dashboard/mine", ahmed);
  assert.equal(admin.targets, null); // not a salesperson
});

test("client 29/11 · the period: today, a month, a quarter, a year, «من / إلى»; a wrong one 400", async () => {
  assert.equal((await call("/dashboard/ahmed?period=decade", { cookie: ahmed })).status, 400);
  assert.equal((await call("/dashboard/ahmed?period=quarter&year=2026", { cookie: ahmed })).status, 400); // year and quarter together
  assert.equal((await call("/dashboard/ahmed?period=range&from=2026-11-10", { cookie: ahmed })).status, 400); // «إلى» missing
  assert.equal((await call("/dashboard/ahmed?period=range&from=2026-11-10&to=2026-11-01", { cookie: ahmed })).status, 400);
  assert.equal((await call("/dashboard/ahmed?tq=2026-Q5", { cookie: ahmed })).status, 400);
  const m = await get<AhmedDashboard>("/dashboard/ahmed?period=month&month=2026-02", ahmed);
  assert.deepEqual([m.period, m.from, m.to, m.quarter], ["month", "2026-02-01", "2026-02-28", "2026-Q1"]);
  const q = await get<AhmedDashboard>("/dashboard/ahmed?period=quarter&year=2026&quarter=1", ahmed);
  assert.deepEqual([q.from, q.to, q.quarter, q.targetQuarter, q.year], ["2026-01-01", "2026-03-31", "2026-Q1", "2026-Q1", "2026"]); // ended: the whole quarter
  const y = await get<AhmedDashboard>("/dashboard/ahmed?period=year&year=2025", ahmed);
  assert.deepEqual([y.from, y.to, y.quarter], ["2025-01-01", "2025-12-31", "2025-Q4"]);
  const r = await get<AhmedDashboard>("/dashboard/ahmed?period=range&from=2026-11-01&to=2026-11-10", ahmed);
  assert.deepEqual([r.from, r.to], ["2026-11-01", "2026-11-10"]);
});

test("client 29/11 · today: the strip, the two funnels, the ranking, the balances, «محتاج انتباهك»", async () => {
  const d = await get<AhmedDashboard>("/dashboard/ahmed", ahmed);
  const thisQuarter = `${cairoDay().slice(0, 4)}-Q${Math.ceil(Number(cairoDay().slice(5, 7)) / 3)}`;
  assert.equal(d.period, "today");
  assert.equal(d.from, d.to);
  assert.ok(d.strip.leads.now >= 1 && typeof d.strip.leads.before === "number");
  assert.ok(d.strip.collected && /^-?\d+\.\d{2}$/.test(d.strip.collected.now));
  assert.equal(typeof d.strip.nearClose, "number");
  assert.ok(d.strip.today && /^-?\d+\.\d{2}$/.test(d.strip.today.received) && /^-?\d+\.\d{2}$/.test(d.strip.today.paid));
  for (const f of [d.funnels.rent, d.funnels.sale]) assert.deepEqual(f.steps.map((s) => s.stage), ["Fresh", "No Answer", "Not Interested", "Interested", "Visit", "Meeting", "Near to Close", "Done Deal"]);
  assert.ok(d.funnels.rent.steps[3]!.count >= 1 && d.funnels.rent.total >= d.funnels.rent.steps.reduce((n, s) => n + s.count, 0)); // this test's Rent lead
  assert.equal(d.funnels.rent.steps.at(-1)!.next, null);
  assert.deepEqual([d.funnels.rent.steps[1]!.next, d.funnels.rent.steps[2]!.next], [null, null]); // client 2/12: No Answer / Not Interested have no %
  // the ranking: everyone, most money first, always this quarter
  assert.equal(d.ranking.quarter, thisQuarter);
  assert.ok(d.ranking.rows.length >= 4);
  assert.ok(d.ranking.rows.every((r, i) => i === 0 || Number(d.ranking.rows[i - 1]!.achieved) >= Number(r.achieved)));
  assert.ok(d.teams.length >= 4 && d.teams.every((t, i) => i === 0 || (d.teams[i - 1]!.percent ?? 0) >= (t.percent ?? 0)));
  assert.equal(d.staleDays, 7);
  assert.deepEqual(d.attention.map((a) => a.key), ["sla", "nearClose", "idle", "installments", "dealRest", "threshold", "bigDeals", "late", "pulled", "blocks", "units", "budget"]);
  const line = (k: string) => d.attention.find((a) => a.key === k)!;
  assert.ok(line("bigDeals").items!.some((x) => x.text === `${T} شركة` && x.href === `/deals?open=${dealId}`)); // 600 m²
  assert.ok(line("installments").items!.some((x) => x.text === `${T} شركة`)); // overdue since 2020, and today's
  assert.ok(d.balances && d.advances);
  assert.match(d.balances.usd!, /^-?\d+\.\d{2}$/); // «خزنة الدولار» (client 29/11)
  assert.match(d.balances.charity!, /^-?\d+\.\d{2}$/); // «حساب لله» (migration dashboard_v2)
  assert.equal(d.balances.custody.length, 3); // the Office Manager's, Procurement's and (client 2/12) the accountant's, in that order
  const holder = (role: string) => prisma.employee.findFirstOrThrow({ where: { user: { roles: { some: { role: { key: role } } } } }, select: { name: true } }).then((e) => e.name);
  assert.deepEqual(d.balances.custody.map((c) => c.name), await Promise.all(["officemgr", "procurement", "accountant"].map(holder)));
  assert.ok(d.marketing && !("costPerQualified" in d.marketing));
});

test("client 29/11 · the period moves the money collected, the inventory and the collections table", async () => {
  const today = await get<AhmedDashboard>("/dashboard/ahmed", ahmed);
  assert.ok(Number(today.money!.collected) >= 4000); // the installment paid today
  assert.ok(today.inventory!.added >= 1 && today.inventory!.rented >= 1);
  assert.equal(today.inventory!.added, today.strip.units.now);
  const mine = today.collections!.find((c) => c.code === `C-${T}`);
  assert.deepEqual(mine && [mine.amount, mine.state], ["6000.00", "partial"]); // what's left on it
  const old = await get<AhmedDashboard>("/dashboard/ahmed?period=range&from=2020-01-01&to=2020-01-31", ahmed);
  assert.equal(old.money!.collected, "0.00");
  assert.deepEqual([old.inventory!.added, old.inventory!.rented, old.inventory!.sold], [0, 0, 0]);
  assert.equal(old.collections![0]!.state, "late"); // overdue first
  assert.ok(old.collections!.some((c) => c.code === `C-${T}` && c.amount === "5000.00" && c.state === "late"));
  assert.ok(!old.collections!.some((c) => c.dueOn > "2020-01-31"));
});

test("client 2/12 · the strip's «Approach» and «Farming»: the activities done in the period, against the previous one", async () => {
  const at = new Date(Date.now() - 60_000);
  const acts = await Promise.all(["Approach", "Approach", "Farming"].map((kind) =>
    prisma.salesActivity.create({ data: { employeeId: salesEmployeeId, kind, place: `${T} مكان`, at, status: "done", doneAt: at }, select: { id: true } })));
  try {
    const s = (await get<AhmedDashboard>("/dashboard/ahmed", ahmed)).strip;
    assert.ok(s.approach.now >= 2 && s.farming.now >= 1);
    assert.ok(s.approach.requests >= 0 && s.farming.units >= 0);
    const old = (await get<AhmedDashboard>("/dashboard/ahmed?period=range&from=2020-01-01&to=2020-01-31", ahmed)).strip;
    assert.deepEqual([old.approach.now, old.farming.now, old.approach.requests, old.farming.units], [0, 0, 0, 0]);
  } finally {
    await prisma.salesActivity.deleteMany({ where: { id: { in: acts.map((a) => a.id) } } });
  }
});

test("client 2/12 · the strip: «Rent X · Sale Y» under Done Deals and New units, the period's expenses, the company's totals", async () => {
  const d = await get<AhmedDashboard>("/dashboard/ahmed", ahmed), s = d.strip;
  for (const c of [s.doneDeals, s.units]) assert.ok(c.rent >= 1 && c.rent + c.sale === c.now); // this test's Rent deal and unit
  // expenses by the period: today's is «مصروفات النهارده» (the same source), a month in 2020 had none
  assert.equal(s.expenses!.now, s.today!.paid);
  const old = await get<AhmedDashboard>("/dashboard/ahmed?period=range&from=2020-01-01&to=2020-01-31", ahmed);
  assert.deepEqual([old.strip.expenses!.now, old.strip.doneDeals.now, old.strip.units.now], ["0.00", 0, 0]);
  // the company's totals don't follow the period; a lead with no type yet is in the total only. Other test files run at
  // the same time and add or remove leads and deals, so compare a pair fetched together, retried until no write fell between
  let same = false;
  for (let i = 0; i < 5 && !same; i++) {
    const [a, b] = await Promise.all([get<AhmedDashboard>("/dashboard/ahmed", ahmed), get<AhmedDashboard>("/dashboard/ahmed?period=range&from=2020-01-01&to=2020-01-31", ahmed)]);
    same = JSON.stringify(a.strip.company) === JSON.stringify(b.strip.company);
  }
  assert.ok(same, "the company's totals change with the period");
  assert.ok(s.company.deals.rent >= 1 && s.company.deals.total === s.company.deals.rent + s.company.deals.sale && s.company.deals.total >= s.doneDeals.now);
  assert.ok(s.company.leads.rent >= 1 && s.company.leads.total >= s.company.leads.rent + s.company.leads.sale);
  assert.equal("activeClients" in s.company, false); // client 2/12: «عملاء Active» is off the strip
  // the Inventory card: this test's Rent unit in «التجمع الخامس» is New Cairo's; each table adds up to its side of «وحدات جديدة»
  const inv = d.inventory!.byArea;
  assert.deepEqual(inv.rent.rows.slice(0, 5).map((r) => r.group), ["newCairo", "maadi", "heliopolis", "nasrCity", "zayed"]);
  assert.ok(inv.rent.rows[0]!.count >= 1);
  for (const side of ["rent", "sale"] as const) {
    assert.equal(inv[side].rows.reduce((n, r) => n + r.count, 0), inv[side].total);
    assert.equal(inv[side].total, s.units[side]);
  }
  assert.deepEqual(old.inventory!.byArea.sale.rows.map((r) => r.count), [0, 0, 0, 0, 0]); // no «مناطق تانية» row when none
});

test("client 2/12 · the teams' table: a salesperson's unit, Farming, open ticket and call count on his row and his team's", async () => {
  const user = await prisma.user.findUniqueOrThrow({ where: { email: SALES }, select: { id: true } });
  const row = async () => {
    const d = await get<AhmedDashboard>("/dashboard/ahmed", ahmed), team = d.teams.find((x) => x.members.some((m) => m.employeeId === salesEmployeeId))!;
    return { team, me: team.members.find((m) => m.employeeId === salesEmployeeId)!, teams: d.teams };
  };
  const before = await row();
  const unit = await prisma.unit.create({ data: { code: `U2-${T}`, type: "Resale", project: `مشروع ${T}`, area: "المعادي", space: 100, condition: "Finished", agentId: salesEmployeeId } });
  const act = await prisma.salesActivity.create({ data: { employeeId: salesEmployeeId, kind: "Farming", place: T, at: new Date(), status: "done", doneAt: new Date() } });
  const tk = await prisma.ticket.create({ data: { type: "request", department: "Operation", title: T, fromUserId: user.id } });
  const call = await prisma.leadCall.create({ data: { leadId, byUserId: user.id } });
  // «ليدز» (client 2/12): held now by «إجمالي الليدز»'s rule: the one with him counts, one in the Draft Admin or archived doesn't
  const held = (n: string, more: object) => prisma.lead.create({ data: { code: `L${n}-${T}`, name: `${T} ${n}`, phones: [], area: "التجمع", type: "Rent", channel: "Facebook", assignedToId: salesEmployeeId, assignedAt: new Date(), createdById: user.id, ...more }, select: { id: true } });
  const mine = await Promise.all([held("H1", {}), held("H2", { draft: "admin" }), held("H3", { archivedAt: new Date() })]);
  try {
    const after = await row();
    for (const k of ["inventory", "farming", "leads", "requests", "calls"] as const) {
      assert.equal(after.me[k], before.me[k] + 1, k);
      assert.equal(after.team[k], before.team[k] + 1, k);
    }
    // a team's numbers are its people's added up; «% KPIs» its people's scores averaged; late days need HR (Ahmed has it)
    for (const t of after.teams) {
      for (const k of ["deals", "visits", "meetings", "inventory", "farming", "leads", "requests", "calls", "late"] as const) assert.equal(t[k], t.members.reduce((n, m) => n + (m[k] ?? 0), 0), k);
      const scores = t.members.flatMap((m) => (m.kpi == null ? [] : [m.kpi]));
      assert.equal(t.kpi, scores.length ? Math.round((scores.reduce((n, x) => n + x, 0) / scores.length) * 10) / 10 : null);
    }
  } finally {
    await prisma.leadCall.delete({ where: { id: call.id } });
    await prisma.lead.deleteMany({ where: { id: { in: mine.map((x) => x.id) } } });
    await prisma.ticket.delete({ where: { id: tk.id } });
    await prisma.salesActivity.delete({ where: { id: act.id } });
    await prisma.unit.delete({ where: { id: unit.id } });
  }
});

test("client 29/11 · «عدد الإعلانات»: marketing types it, a salesperson can't, the dashboard adds it up", async () => {
  const day = cairoDay();
  assert.equal((await call("/marketing/ad-counts", { method: "POST", cookie: sales, body: { day, channel: CHANNEL, count: 3 } })).status, 403);
  assert.equal((await call("/marketing/ad-counts", { method: "POST", cookie: marketing, body: { day, channel: "", count: 3 } })).status, 400);
  const a = await call("/marketing/ad-counts", { method: "POST", cookie: marketing, body: { day, channel: CHANNEL, count: 3 } });
  assert.equal(a.status, 201);
  const b = await call("/marketing/ad-counts", { method: "POST", cookie: marketing, body: { day, channel: CHANNEL, count: 2 } });
  const row = b.body as AdCountRow;
  assert.equal((await call(`/marketing/ad-counts/${row.id}`, { method: "PATCH", cookie: marketing, body: { day, channel: CHANNEL, count: 4 } })).status, 200);
  assert.equal((await call(`/marketing/ad-counts/${row.id}`, { method: "PATCH", cookie: sales, body: { day, channel: CHANNEL, count: 9 } })).status, 403);
  const list = await get<AdCountRow[]>(`/marketing/ad-counts?month=${day.slice(0, 7)}`, marketing);
  assert.equal(list.filter((r) => r.channel === CHANNEL).reduce((s, r) => s + r.count, 0), 7);
  const d = await get<AhmedDashboard>("/dashboard/ahmed", ahmed);
  assert.equal(d.marketing!.ads.find((x) => x.channel === CHANNEL)?.count, 7);
  const audit = await prisma.auditLog.count({ where: { entity: "AdCount", entityId: row.id } });
  assert.equal(audit, 2); // created, then edited
  assert.equal((await call(`/marketing/ad-counts/${row.id}`, { method: "DELETE", cookie: sales })).status, 403);
  assert.equal((await call(`/marketing/ad-counts/${row.id}`, { method: "DELETE", cookie: marketing })).status, 204);
  const old = await get<AhmedDashboard>("/dashboard/ahmed?period=range&from=2020-01-01&to=2020-01-31", ahmed);
  assert.equal(old.marketing!.ads.find((x) => x.channel === CHANNEL), undefined); // not in that period
});

test("client 29/11 · «Block leads»: Operations hands 2 leads at once to a salesperson; one lead alone isn't a block", async () => {
  const heba = await session("hebasalah@places-egy.com");
  const [from, hebaEmp] = await Promise.all([
    prisma.employee.findFirstOrThrow({ where: { user: { email: "zeyad.medhat@places-egy.com" } }, select: { id: true } }),
    prisma.employee.findFirstOrThrow({ where: { user: { email: "hebasalah@places-egy.com" } }, select: { name: true } }),
  ]);
  for (let n = 1; n <= 3; n++) {
    blockLeads.push((await prisma.lead.create({ data: {
      code: `L-${T}B${n}`, name: `${T} بلوك ${n}`, phones: [], area: "التجمع الخامس", type: "Rent", channel: "Facebook", stage: "FRESH", assignedToId: from.id, assignedAt: new Date(), createdById: "e2e",
    } })).id);
  }
  // the hand assignments use up his turns (Q2): put them back, so other files' rotations aren't moved
  const skips = async () => ((await prisma.setting.findUnique({ where: { key: "routing" } }))?.value as { skipTurns?: Record<string, number> } | undefined)?.skipTurns?.[salesEmployeeId];
  const skipBefore = await skips();
  try {
    assert.equal((await call("/leads/batch", { method: "POST", cookie: sales, body: { ids: blockLeads.slice(0, 2), to: salesEmployeeId } })).status, 403); // a salesperson doesn't hand out
    const r = await call("/leads/batch", { method: "POST", cookie: heba, body: { ids: blockLeads.slice(0, 2), to: salesEmployeeId } });
    assert.deepEqual(r.body, { done: 2, failed: [] });
    assert.equal((await call(`/leads/${blockLeads[2]}/assign`, { method: "POST", cookie: heba, body: { to: salesEmployeeId } })).status, 200);
  } finally {
    await prisma.$executeRaw`UPDATE "system"."Setting" SET "value" = jsonb_set("value", ARRAY['skipTurns', ${salesEmployeeId}], ${JSON.stringify(skipBefore ?? 0)}::jsonb) WHERE "key" = 'routing'`;
  }
  const d = await get<AhmedDashboard>("/dashboard/ahmed", ahmed);
  const line = d.attention.find((a) => a.key === "blocks")!;
  const day = cairoDay();
  const mine = line.items!.filter((x) => x.href === `/leads?assignedToId=${salesEmployeeId}&assignedFrom=${day}&assignedTo=${day}` && x.block?.by === hebaEmp.name);
  assert.equal(mine.length, 1); // the batch is one block; the lead handed alone isn't one
  assert.equal(mine[0]!.block!.leads, 2);
  assert.equal(mine[0]!.sub, day);
  assert.ok(line.count >= 1 && line.count <= line.items!.length); // salespeople, not blocks
  const old = await get<AhmedDashboard>("/dashboard/ahmed?period=range&from=2020-01-01&to=2020-01-31", ahmed);
  assert.equal(old.attention.find((a) => a.key === "blocks")!.count, 0); // not in that period
});

test("client 29/11 · migration new_cairo_area: «القاهرة الجديدة» (a lead with no area) is in the areas list", async () => {
  const s = await get<{ areas: { value: string; active: boolean }[] }>("/settings", ahmed);
  assert.equal(s.areas.filter((a) => a.value === "القاهرة الجديدة").length, 1);
});

test("client 2/12 · «المشتريات» and «الجزاءات»: what was bought and the penalties given in the period, with their totals", async () => {
  const admin = await prisma.user.findUniqueOrThrow({ where: { email: "ahmed.eslam@places-egy.com" }, select: { id: true } });
  const line = await prisma.account.findFirstOrThrow({ where: { code: { startsWith: "5" } }, select: { id: true } });
  const sum = (xs: string[]) => xs.reduce((s, x) => s + Math.round(Number(x) * 100), 0);
  const base = await get<AhmedDashboard>("/dashboard/ahmed", ahmed);
  const buy = (item: string, status: string, settledAt: Date | null) =>
    prisma.purchase.create({ data: { item, amount: "150.50", accountId: line.id, status, settledAt, createdById: admin.id } });
  const pen = (text: string, day: string, status: string) =>
    prisma.penalty.create({ data: { employeeId: salesEmployeeId, day: new Date(`${day}T00:00:00Z`), text, deductionDays: 1, byUserId: admin.id, status } });
  const purchases = await Promise.all([buy(`${T} 2 كيلو لبن`, "Settled", new Date()), buy(`${T} قديم`, "Posted", new Date("2020-03-01T10:00:00Z")), buy(`${T} لسه`, "Approved", null)]);
  const penalties = await Promise.all([pen(`${T} تأخير`, cairoDay(), "pending"), pen(`${T} مرفوض`, cairoDay(), "rejected"), pen(`${T} قديم`, "2020-03-01", "approved")]);
  try {
    const d = await get<AhmedDashboard>("/dashboard/ahmed", ahmed);
    assert.ok(d.purchases && d.penalties && base.purchases && base.penalties);
    // only the one settled today: not the old one, not the one approved but not bought yet
    assert.deepEqual(d.purchases.items.filter((p) => p.item.startsWith(T)).map((p) => p.item), [`${T} 2 كيلو لبن`]);
    assert.equal(d.purchases.count, base.purchases.count + 1);
    assert.equal(sum([d.purchases.total]), sum([base.purchases.total]) + 15050);
    // the penalty given today and still waiting for HR; not the rejected one, not 2020's
    const mine = d.penalties.items.filter((p) => p.text.startsWith(T));
    assert.deepEqual(mine.map((p) => [p.text, p.status, p.deductionDays]), [[`${T} تأخير`, "pending", 1]]);
    assert.equal(sum([d.penalties.total]), sum(d.penalties.items.map((p) => p.deductionAmount)));
    assert.equal(sum([d.penalties.total]), sum([base.penalties.total]) + sum([mine[0]!.deductionAmount]));
    // the period moves both: the old ones show in their own range
    const old = await get<AhmedDashboard>("/dashboard/ahmed?period=range&from=2020-03-01&to=2020-03-01", ahmed);
    assert.ok(old.purchases?.items.some((p) => p.item === `${T} قديم`));
    assert.ok(old.penalties?.items.some((p) => p.text === `${T} قديم`));
  } finally {
    await prisma.purchase.deleteMany({ where: { id: { in: purchases.map((p) => p.id) } } });
    await prisma.penalty.deleteMany({ where: { id: { in: penalties.map((p) => p.id) } } });
  }
});

test("client 2/12 · «رتّب الداشبورد»: each person's own layout; an unknown card 400; not signed in 401", async () => {
  // the two used here get theirs back after (the DB is shared)
  const users = await prisma.user.findMany({ where: { email: { in: [SALES, MARKETING] } }, select: { id: true, dashboardCards: true } });
  try {
    await prisma.user.updateMany({ where: { email: MARKETING }, data: { dashboardCards: Prisma.DbNull } });
    // client 2/12 «كل رقم لوحده»: a strip tile is a card of its own (moved, resized, hidden)
    const cards = [{ id: "teams", size: "full", hidden: false }, { id: "collected", size: "l", hidden: false }, { id: "paid", size: null, hidden: true }];
    assert.equal((await call("/dashboard/my-layout", { method: "PUT", cookie: sales, body: { cards } })).status, 200);
    const mine = await get<MyDashLayout>("/dashboard/my-layout", sales);
    assert.deepEqual(mine.cards.slice(0, 3), cards);
    assert.equal(mine.cards.length, DASH_CARDS.length); // the cards he didn't send come after, at their own size
    assert.deepEqual(mine.cards[3], { id: "allLeads", size: null, hidden: false });
    // a layout saved before, with the whole strip as one item: its tiles where it was, in today's order
    await prisma.user.updateMany({ where: { email: MARKETING }, data: { dashboardCards: [{ id: "teams", size: "l", hidden: false }, { id: "strip", size: "full", hidden: false }] } });
    const old = await get<MyDashLayout>("/dashboard/my-layout", marketing);
    assert.deepEqual(old.cards.slice(0, 1 + STRIP_TILES.length).map((c) => c.id), ["teams", ...STRIP_TILES]);
    assert.ok(!old.cards.some((c) => (c.id as string) === "strip") && old.cards.length === DASH_CARDS.length);
    await prisma.user.updateMany({ where: { email: MARKETING }, data: { dashboardCards: Prisma.DbNull } });
    // someone else's page is untouched: today's order
    assert.deepEqual((await get<MyDashLayout>("/dashboard/my-layout", marketing)).cards.map((c) => c.id), [...DASH_CARDS]);
    for (const bad of [[{ id: "nope", size: "s", hidden: false }], [{ id: "teams", size: "huge", hidden: false }], [cards[0], cards[0]]])
      assert.equal((await call("/dashboard/my-layout", { method: "PUT", cookie: sales, body: { cards: bad } })).status, 400);
    assert.deepEqual((await get<MyDashLayout>("/dashboard/my-layout", sales)).cards.slice(0, 3), cards); // a refused one changed nothing
    assert.equal((await call("/dashboard/my-layout")).status, 401);
    assert.equal((await call("/dashboard/my-layout", { method: "PUT", body: { cards } })).status, 401);
  } finally {
    for (const u of users) await prisma.user.update({ where: { id: u.id }, data: { dashboardCards: u.dashboardCards ?? Prisma.DbNull } });
  }
});

test("client 2/12 · «دخل السيلز»: a commission paid in the period shows, one outside doesn't; «هولد» shows a commission not paid yet", async () => {
  const admin = await prisma.user.findUniqueOrThrow({ where: { email: "ahmed.eslam@places-egy.com" }, select: { id: true } });
  const [parent, expense] = await Promise.all(["21103", "5302"].map((code) => prisma.account.findUniqueOrThrow({ where: { code }, select: { id: true } })));
  const cents = (x: string) => Math.round(Number(x) * 100);
  const mine = (d: AhmedDashboard) => d.income!.rows.find((r) => r.employeeId === salesEmployeeId)!;
  // his own 21103 account (one is opened at his first commission; this one goes away after when it's ours)
  const own = await prisma.account.findFirst({ where: { partyType: "sales", partyId: salesEmployeeId }, select: { id: true } });
  const acc = own ?? await prisma.account.create({ data: { code: `21103${T}`, name: `${T} عمولة`, parentId: parent!.id, nature: "cr", partyType: "sales", partyId: salesEmployeeId } });
  const base = await get<AhmedDashboard>("/dashboard/ahmed", ahmed);
  const baseOld = await get<AhmedDashboard>("/dashboard/ahmed?period=range&from=2020-01-01&to=2020-01-31", ahmed);
  assert.ok(base.income && mine(base), "he is on the ranking, so on «دخل السيلز»");
  assert.deepEqual(base.income.rows.map((r) => r.employeeId), base.ranking.rows.map((r) => r.employeeId)); // the same people, the same order
  const move = (date: string, amount: string) => prisma.treasuryMove.create({ data: {
    kind: "commission", date: new Date(`${date}T00:00:00Z`), amount, party: T, memo: `${T} عمولة`, entryId: `${T}-${date}`, createdById: admin.id,
  } });
  const moves = [await move(cairoDay(), "1234.50"), await move("2020-01-15", "777.00")];
  const payouts = await Promise.all(moves.map((m) => prisma.commissionPayout.create({ data: { employeeId: salesEmployeeId, amount: m.amount, moveId: m.id, createdById: admin.id } })));
  // 2,500 commission booked to him (Dr 5302 / Cr his 21103), not paid yet
  const entry = await prisma.journalEntry.create({ data: { date: new Date(), nature: "قيد يدوي", source: "manual", memo: `${T} عمولة مستحقة`, createdById: admin.id,
    lines: { create: [{ accountId: expense!.id, debit: "2500" }, { accountId: acc.id, credit: "2500" }] } } });
  try {
    const d = await get<AhmedDashboard>("/dashboard/ahmed", ahmed), r = mine(d), b = mine(base);
    assert.equal(cents(r.commissions), cents(b.commissions) + 123450); // today's, not 2020's
    assert.equal(cents(r.total), cents(b.total) + 123450);
    assert.equal(cents(r.hold), cents(b.hold) + 250000);
    assert.equal(cents(r.total), cents(r.commissions) + cents(r.salaries) + cents(r.rewards));
    for (const k of ["hold", "total", "commissions", "salaries", "rewards"] as const)
      assert.equal(cents(d.income!.total[k]), d.income!.rows.reduce((s, x) => s + cents(x[k]), 0), k);
    // the old one shows in its own period
    assert.equal(cents(mine(await get<AhmedDashboard>("/dashboard/ahmed?period=range&from=2020-01-01&to=2020-01-31", ahmed)).commissions), cents(mine(baseOld).commissions) + 77700);
    // a salesperson gets neither the page nor the card
    assert.equal((await call("/dashboard/ahmed", { cookie: sales })).status, 403);
  } finally {
    await prisma.journalEntry.delete({ where: { id: entry.id } });
    await prisma.commissionPayout.deleteMany({ where: { id: { in: payouts.map((p) => p.id) } } });
    await prisma.treasuryMove.deleteMany({ where: { id: { in: moves.map((m) => m.id) } } });
    if (!own) await prisma.account.delete({ where: { id: acc.id } });
  }
});

test("client 2/12 · «إجمالي الليدز في الشركة»: a lead waiting in the Draft Admin isn't counted, nor in «Rent X · Sale Y»", async () => {
  const admin = await prisma.user.findUniqueOrThrow({ where: { email: "ahmed.eslam@places-egy.com" }, select: { id: true } });
  const lead = (n: string, draft: string | null) => prisma.lead.create({ data: {
    code: `L-${T}${n}`, name: `${T} ${n}`, phones: [], area: "التجمع", type: "Rent", channel: "Facebook", stage: "FRESH", draft, assignedToId: draft ? null : salesEmployeeId, assignedAt: new Date(), createdById: admin.id,
  } });
  const leads = [await lead("DA", "admin"), await lead("OK", null)];
  try {
    // other test files add and remove leads meanwhile, so measure one lead's own effect: with its salesperson vs moved to
    // the Draft Admin, back to back; retried until no other write fell between the two reads
    const company = async () => (await get<AhmedDashboard>("/dashboard/ahmed", ahmed)).strip.company.leads;
    let diff: number[] = [];
    for (let i = 0; i < 5; i++) {
      const counted = await company();
      await prisma.lead.update({ where: { id: leads[1]!.id }, data: { draft: "admin", assignedToId: null } });
      const drafted = await company();
      await prisma.lead.update({ where: { id: leads[1]!.id }, data: { draft: null, assignedToId: salesEmployeeId } });
      diff = [counted.total - drafted.total, counted.rent - drafted.rent, counted.sale - drafted.sale];
      if (diff[0] === 1 && diff[1] === 1 && diff[2] === 0) break;
    }
    assert.deepEqual(diff, [1, 1, 0]); // counted with its salesperson, not while waiting in the Draft Admin
  } finally {
    await prisma.lead.deleteMany({ where: { id: { in: leads.map((l) => l.id) } } });
  }
});
