import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DASH_CARDS, NANCY_CARDS, STRIP_TILES, TL_CARDS, incomeTotals, salesIncome, DEFAULT_STALE_NEAR_CLOSE_DAYS, comparisonWindows, mergeDashLayout, conversionRate, dueSoonEnd, funnelOf, funnelSteps, isBigDeal, leadBlocks, overdueFirst, periodDays, quartersBetween, rankByAchieved, rentSale, targetPace, teamKpi, teamTone, unitsByArea, areaGroupOf, workingDays,
} from "../src/dashboard-ahmed.ts";
import { PLACES_CALENDAR } from "../src/business-time.ts";

const EGP = 100; // piasters
const iso = (d: Date) => d.toISOString();
// Monday 16 Nov 2026, 14:30 Cairo (UTC+2)
const now = new Date("2026-11-16T12:30:00Z");

test("today vs yesterday up to the same time", () => {
  const w = comparisonWindows("today", now);
  assert.equal(iso(w.current.from), "2026-11-15T22:00:00.000Z");
  assert.equal(iso(w.current.to), iso(now));
  assert.equal(iso(w.previous.from), "2026-11-14T22:00:00.000Z");
  assert.equal(iso(w.previous.to), "2026-11-15T12:30:00.000Z"); // yesterday 14:30
});

test("the office week (Saturday–Friday) vs last week up to the same point", () => {
  const w = comparisonWindows("week", now);
  assert.equal(iso(w.current.from), "2026-11-13T22:00:00.000Z"); // Saturday 14 Nov
  assert.equal(iso(w.previous.from), "2026-11-06T22:00:00.000Z"); // Saturday 7 Nov
  assert.equal(iso(w.previous.to), "2026-11-09T12:30:00.000Z"); // Monday 9 Nov 14:30
});

test("this month vs last month for as many days; never past the previous one's end", () => {
  const w = comparisonWindows("month", now);
  assert.equal(iso(w.current.from), "2026-10-31T22:00:00.000Z");
  assert.equal(iso(w.previous.from), "2026-09-30T21:00:00.000Z"); // 1 Oct, summer time
  // 31 Dec: November has 30 days, so the previous window stops at 1 Dec
  const end = comparisonWindows("month", new Date("2026-12-31T15:00:00Z"));
  assert.equal(iso(end.previous.to), iso(end.current.from));
});

test("a quarter: the current one so far, an ended one whole, against the quarter before", () => {
  const q4 = comparisonWindows("quarter", now);
  assert.equal(iso(q4.current.to), iso(now));
  assert.equal(q4.previous.to.getTime() - q4.previous.from.getTime(), now.getTime() - q4.current.from.getTime()); // as long
  const q3 = comparisonWindows("quarter", now, PLACES_CALENDAR, { quarter: "2026-Q3" });
  assert.equal(iso(q3.current.to), iso(q4.current.from)); // ended: all of it
  assert.equal(iso(q3.previous.to), iso(q3.current.from)); // Q2 whole too, not running into Q3
  const future = comparisonWindows("quarter", now, PLACES_CALENDAR, { quarter: "2027-Q1" });
  assert.equal(future.current.to.getTime(), future.current.from.getTime()); // nothing yet
});

test("working days: no Fridays, no official holidays", () => {
  assert.equal(workingDays("2026-11-01", "2026-11-30"), 26); // Fridays 6, 13, 20, 27
  assert.equal(workingDays("2026-11-01", "2026-11-30", { ...PLACES_CALENDAR, holidays: new Set(["2026-11-02"]) }), 25);
});

test("the target line: goal × working days gone ÷ working days, and what's needed a day", () => {
  // November: 26 working days, the 16th is the 14th of them (today included); 13 days left counting today
  const p = targetPace({ goal: 2_600_000 * EGP, achieved: 1_000_000 * EGP, from: "2026-11-01", to: "2026-11-30", today: "2026-11-16" });
  assert.equal(p.expected, 1_400_000 * EGP);
  assert.equal(p.perDay, Math.ceil((1_600_000 * EGP) / 13));
  assert.equal(targetPace({ goal: 100, achieved: 120, from: "2026-11-01", to: "2026-11-30", today: "2026-11-16" }).perDay, null); // reached
  assert.deepEqual(targetPace({ goal: 0, achieved: 0, from: "2026-11-01", to: "2026-11-30", today: "2026-11-16" }), { expected: 0, perDay: null });
  const over = targetPace({ goal: 2_600_000 * EGP, achieved: 0, from: "2026-11-01", to: "2026-11-30", today: "2026-12-05" });
  assert.deepEqual(over, { expected: 2_600_000 * EGP, perDay: null }); // the period ended
});

test("conversion to the next stage and the teams' colours", () => {
  assert.equal(conversionRate(40, 10), 25);
  assert.equal(conversionRate(0, 3), null);
  // client 2/12: No Answer and Not Interested sit after Fresh with no % of their own; Fresh's is into Interested
  const steps = funnelSteps([100, 30, 20, 40, 10, 5, 2, 1]);
  assert.deepEqual(steps.map((s) => s.stage), ["Fresh", "No Answer", "Not Interested", "Interested", "Visit", "Meeting", "Near to Close", "Done Deal"]);
  assert.deepEqual(steps.map((s) => s.next), [40, null, null, 25, 50, 40, 50, null]);
  assert.equal(teamTone(100), "ok");
  assert.equal(teamTone(70), "warn");
  assert.equal(teamTone(69.9), "bad");
  assert.equal(teamTone(null), "bad");
  // client 2/12 «% KPIs»: the people's card scores averaged, one without a card left out
  assert.equal(teamKpi([80, 95, null, 70.5]), 81.8);
  assert.equal(teamKpi([null]), null);
});

test("the periods are whole Cairo days, with the previous one", () => {
  assert.deepEqual(periodDays("today", now), { current: { from: "2026-11-16", to: "2026-11-16" }, previous: { from: "2026-11-15", to: "2026-11-15" } });
  assert.deepEqual(periodDays("week", now), { current: { from: "2026-11-14", to: "2026-11-20" }, previous: { from: "2026-11-07", to: "2026-11-13" } });
  assert.deepEqual(periodDays("month", now), { current: { from: "2026-11-01", to: "2026-11-30" }, previous: { from: "2026-10-01", to: "2026-10-31" } });
  assert.deepEqual(periodDays("month", new Date("2026-03-10T10:00:00Z")).previous, { from: "2026-02-01", to: "2026-02-28" });
  assert.deepEqual(periodDays("quarter", now, PLACES_CALENDAR, { quarter: "2026-Q1" }), { current: { from: "2026-01-01", to: "2026-03-31" }, previous: { from: "2025-10-01", to: "2025-12-31" } });
});

test("client 29/11 · a month, a year or «من / إلى» picked", () => {
  assert.deepEqual(periodDays("month", now, PLACES_CALENDAR, { month: "2026-02" }), { current: { from: "2026-02-01", to: "2026-02-28" }, previous: { from: "2026-01-01", to: "2026-01-31" } });
  assert.deepEqual(periodDays("month", now, PLACES_CALENDAR, { month: "2026-01" }).previous, { from: "2025-12-01", to: "2025-12-31" });
  assert.deepEqual(periodDays("year", now), { current: { from: "2026-01-01", to: "2026-12-31" }, previous: { from: "2025-01-01", to: "2025-12-31" } });
  assert.deepEqual(periodDays("year", now, PLACES_CALENDAR, { year: "2025" }).current, { from: "2025-01-01", to: "2025-12-31" });
  // 10 days: the previous 10 right before
  assert.deepEqual(periodDays("range", now, PLACES_CALENDAR, { from: "2026-11-01", to: "2026-11-10" }), { current: { from: "2026-11-01", to: "2026-11-10" }, previous: { from: "2026-10-22", to: "2026-10-31" } });
  const past = comparisonWindows("range", now, PLACES_CALENDAR, { from: "2026-11-01", to: "2026-11-10" });
  assert.equal(iso(past.current.to), "2026-11-10T22:00:00.000Z"); // ended: all of it
  assert.ok(past.previous.to <= past.current.from); // never into the current one (the summer-time hour aside)
  const year = comparisonWindows("year", now);
  assert.equal(iso(year.current.to), iso(now)); // this year so far
});

test("client 29/11 · «محتاج انتباهك»: 7 days in Near to Close, over 500 m², due within 7 days", () => {
  assert.equal(DEFAULT_STALE_NEAR_CLOSE_DAYS, 7);
  assert.equal(isBigDeal(501), true);
  assert.equal(isBigDeal(500), false);
  assert.equal(dueSoonEnd("2026-11-28"), "2026-12-05");
});

test("client 29/11 · Rent's funnel and Sale's (Resale, Primary, Income)", () => {
  assert.deepEqual(["Rent", "Resale", "Primary", "Income"].map(funnelOf), ["rent", "sale", "sale", "sale"]);
});

test("client 29/11 · the quarters a period touches («مين خد Threshold»)", () => {
  assert.deepEqual(quartersBetween("2026-11-01", "2026-11-30"), ["2026-Q4"]);
  assert.deepEqual(quartersBetween("2025-12-20", "2026-04-02"), ["2025-Q4", "2026-Q1", "2026-Q2"]);
});

test("client 29/11 · collections overdue first, then by day; sales by the money they brought", () => {
  const rows = [{ dueOn: "2026-12-01", state: "due" }, { dueOn: "2026-11-20", state: "late" }, { dueOn: "2026-11-25", state: "partial" }, { dueOn: "2026-11-01", state: "late" }];
  assert.deepEqual(overdueFirst(rows).map((r) => r.dueOn), ["2026-11-01", "2026-11-20", "2026-11-25", "2026-12-01"]);
  const sales = [{ n: "a", achieved: 300_000 * EGP, percent: 30 }, { n: "b", achieved: 500_000 * EGP, percent: 50 }, { n: "c", achieved: 0, percent: null }, { n: "d", achieved: 300_000 * EGP, percent: 60 }];
  assert.deepEqual(rankByAchieved(sales).map((r) => r.n), ["b", "d", "a", "c"]);
});

test("client 29/11 · «Block leads»: 2+ leads handed to one salesperson in one action; one lead alone isn't a block", () => {
  const at = (min: number) => new Date(Date.UTC(2026, 10, 16, 10, min));
  const moves = [
    { batch: "b1", toId: "anas", byUserId: "ops", at: at(1) }, { batch: "b1", toId: "anas", byUserId: "ops", at: at(0) }, { batch: "b1", toId: "anas", byUserId: "ops", at: at(2) },
    { batch: "b2", toId: "mona", byUserId: "tl", at: at(30) }, // one lead: no block
    { batch: "b3", toId: "anas", byUserId: "tl", at: at(40) }, { batch: "b3", toId: "anas", byUserId: "tl", at: at(41) },
  ];
  assert.deepEqual(leadBlocks(moves), [{ toId: "anas", byUserId: "tl", at: at(40), leads: 2 }, { toId: "anas", byUserId: "ops", at: at(0), leads: 3 }]);
  assert.equal(new Set(leadBlocks(moves).map((b) => b.toId)).size, 1); // the line counts salespeople, not blocks
  assert.deepEqual(leadBlocks([]), []);
});

test("client 2/12 · «Rent X · Sale Y»: Resale, Primary and Income are Sale", () => {
  assert.deepEqual(rentSale([{ type: "Rent", count: 4 }, { type: "Resale", count: 2 }, { type: "Primary", count: 1 }, { type: "Income", count: 3 }]), { total: 10, rent: 4, sale: 6 });
  assert.deepEqual(rentSale([{ type: "Rent", count: 1 }, { type: "", count: 2 }]), { total: 3, rent: 1, sale: 0 }); // a lead with no type yet: the total only
  assert.deepEqual(rentSale([]), { total: 0, rent: 0, sale: 0 });
});

test("client 2/12 · the Inventory card: new units by area group, Rent and Sale apart", () => {
  assert.equal(areaGroupOf(" التجمع الخامس "), "newCairo");
  assert.equal(areaGroupOf("اكتوبر"), "zayed"); // typed without the hamza
  assert.equal(areaGroupOf("مصر الجديدة"), "heliopolis");
  assert.equal(areaGroupOf("العاصمة الإدارية"), "other");
  assert.equal(areaGroupOf(null), "other");
  const t = unitsByArea([
    { type: "Rent", area: "القاهرة الجديدة", count: 3 }, { type: "Rent", area: "التجمع الخامس", count: 2 }, { type: "Rent", area: "المعادي", count: 1 },
    { type: "Resale", area: "الشيخ زايد", count: 4 }, { type: "Primary", area: "العاصمة الإدارية", count: 2 }, { type: "Income", area: "", count: 1 },
  ]);
  assert.deepEqual(t.rent, { total: 6, rows: [{ group: "newCairo", count: 5 }, { group: "maadi", count: 1 }, { group: "heliopolis", count: 0 }, { group: "nasrCity", count: 0 }, { group: "zayed", count: 0 }] });
  assert.deepEqual(t.sale.rows.map((r) => [r.group, r.count]), [["newCairo", 0], ["maadi", 0], ["heliopolis", 0], ["nasrCity", 0], ["zayed", 4], ["other", 3]]);
  assert.equal(t.sale.total, 7);
});

test("«رتّب الداشبورد»: the saved order first, unknown and repeated ids dropped, new cards at the end at their own size", () => {
  assert.deepEqual(mergeDashLayout(null).map((c) => c.id), [...DASH_CARDS]); // nothing saved = today's page
  assert.ok(mergeDashLayout(null).every((c) => c.size === null && !c.hidden));
  const m = mergeDashLayout([{ id: "teams", size: "full" }, { id: "gone", size: "s" }, { id: "collected", hidden: true }, { id: "teams", size: "s" }]);
  assert.deepEqual(m.slice(0, 2), [{ id: "teams", size: "full", hidden: false }, { id: "collected", size: null, hidden: true }]);
  assert.equal(m.length, DASH_CARDS.length);
  assert.deepEqual(m[2], { id: "allLeads", size: null, hidden: false }); // the rest in today's order
});

test("client 2/12 «كل رقم لوحده»: every strip tile is its own card; an old saved «strip» becomes its tiles where it was", () => {
  assert.deepEqual(DASH_CARDS.slice(0, STRIP_TILES.length), [...STRIP_TILES]); // today's look: the numbers first, in their order
  for (const cards of [NANCY_CARDS, TL_CARDS]) assert.ok(STRIP_TILES.every((id) => (cards as readonly string[]).includes(id)));
  // saved before: Teams, then the strip (made Full), then Targets hidden
  const m = mergeDashLayout([{ id: "teams", size: "l" }, { id: "strip", size: "full" }, { id: "targets", hidden: true }]);
  assert.deepEqual(m.slice(0, 1 + STRIP_TILES.length).map((c) => c.id), ["teams", ...STRIP_TILES]);
  assert.ok(m.slice(1, 1 + STRIP_TILES.length).every((c) => c.size === null && !c.hidden)); // each tile at its own size
  assert.deepEqual(m[1 + STRIP_TILES.length], { id: "targets", size: null, hidden: true });
  assert.equal(m.length, DASH_CARDS.length);
  assert.ok(!m.some((c) => (c.id as string) === "strip"));
  // a hidden strip hides every tile; a tile also saved on its own keeps its first place
  const h = mergeDashLayout([{ id: "paid", size: "m" }, { id: "strip", hidden: true }], TL_CARDS);
  assert.deepEqual(h[0], { id: "paid", size: "m", hidden: false });
  assert.ok(h.filter((c) => (STRIP_TILES as readonly string[]).includes(c.id) && c.id !== "paid").every((c) => c.hidden));
  assert.equal(h.length, TL_CARDS.length);
});

test("client 2/12 «دخل السيلز»: «اخد إجمالي» = commissions + salaries + rewards; the KPI reward out of the net; totals", () => {
  // 12,000 net in November with a 2,000 KPI reward in it, 10,000 net in December, 15,000 commission paid, 7,500 still held
  const a = salesIncome({ hold: 750_000, commissions: 1_500_000, payroll: [{ net: 1_200_000, kpi: 200_000 }, { net: 1_000_000, kpi: -50_000 }] });
  assert.deepEqual(a, { hold: 750_000, total: 3_700_000, commissions: 1_500_000, salaries: 2_000_000, rewards: 200_000 });
  assert.equal(a.total, a.commissions + a.salaries + a.rewards);
  // a reward above what was left after the advance: never more than the net paid
  assert.deepEqual(salesIncome({ hold: 0, commissions: 0, payroll: [{ net: 100_000, kpi: 300_000 }] }), { hold: 0, total: 100_000, commissions: 0, salaries: 0, rewards: 100_000 });
  const none = salesIncome({ hold: -20_000, commissions: 0, payroll: [] });
  assert.deepEqual(incomeTotals([a, none]), { hold: 730_000, total: 3_700_000, commissions: 1_500_000, salaries: 2_000_000, rewards: 200_000 });
  assert.deepEqual(incomeTotals([]), { hold: 0, total: 0, commissions: 0, salaries: 0, rewards: 0 });
});
