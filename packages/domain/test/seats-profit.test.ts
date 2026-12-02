import { test } from "node:test";
import assert from "node:assert/strict";
import { contractMonths, periodMonths, seatsProfit, type SeatProfitColumn } from "../src/seats-profit.ts";
import { egp } from "../src/money.ts";

// one building: we rent it at 40,000 from 1/1/2025 (+10% a year), let it at 60,000 from 1/8/2025 to 31/7/2030 (+10% a year),
// 600,000 fit-out and 120,000 other expenses spread over the client's 60 months (10,000 + 2,000 a month)
const columns: SeatProfitColumn[] = [
  { id: "fit", type: "number", fixed: "fitout" }, { id: "exp", type: "number", fixed: "expenses" },
  { id: "l", type: "number", fixed: null, profitRole: "landlordRent" }, { id: "c", type: "number", fixed: null, profitRole: "clientRent" },
  { id: "lp", type: "number", fixed: null, profitRole: "landlordIncrease" }, { id: "cp", type: "number", fixed: null, profitRole: "clientIncrease" },
  { id: "ls", type: "date", fixed: null, profitRole: "landlordStart" }, { id: "cs", type: "date", fixed: null, profitRole: "clientStart" },
  { id: "ce", type: "date", fixed: null, profitRole: "clientEnd" }, { id: "cm", type: "number", fixed: null, profitRole: "clientMonths" },
];
const building = { fit: "600000", exp: "120000", l: "40000", c: "60000", lp: "10", cp: "10", ls: "2025-01-01", cs: "2025-08-01", ce: "2030-07-31" };
const one = (cells: Record<string, string>, period: string) => seatsProfit(columns, [{ id: "b", cells }], periodMonths(period))[0]!;

test("the periods' months, and a contract's length with its last day included", () => {
  assert.deepEqual(periodMonths("2026-Q4"), ["2026-10", "2026-11", "2026-12"]);
  assert.equal(periodMonths("2026").length, 12);
  assert.deepEqual(periodMonths("2026-02"), ["2026-02"]);
  assert.equal(contractMonths("2025-08-01", "2030-07-31"), 60);
  assert.equal(contractMonths("2026-01-15", "2027-01-14"), 12);
});

test("a month: the landlord's first increase (Jan 2026) → 60,000 − 44,000 = 16,000 gross, − 10,000 fit-out − 2,000 expenses = 4,000 net", () => {
  const r = one(building, "2026-01");
  assert.deepEqual([r.gross, r.net, r.missing], [egp(16_000), egp(4_000), []]);
});

test("a quarter with the client's anniversary inside (August): July at 60,000, August and September at 66,000", () => {
  const r = one(building, "2026-Q3");
  assert.equal(r.gross, egp(60_000 + 66_000 * 2 - 44_000 * 3)); // 60,000
  assert.equal(r.net, egp(60_000 - 12_000 * 3)); // 24,000
});

test("year 2 compounds: Sep 2027 = 72,600 − 48,400 = 24,200 gross, 12,200 net", () => {
  const r = one(building, "2027-09");
  assert.deepEqual([r.gross, r.net], [egp(24_200), egp(12_200)]);
});

test("before the client comes, the landlord's rent is a loss; the fit-out is back after 31 months", () => {
  const r = one(building, "2025-03");
  assert.deepEqual([r.gross, r.net], [egp(-40_000), egp(-40_000)]);
  assert.equal(r.payback, 31);
});

test("no end date: «مدة عقد العميل بالشهور» spreads the same; a missing input shows what's missing instead of a number", () => {
  const noEnd: Record<string, string> = { ...building, ce: "" };
  assert.equal(one({ ...noEnd, cm: "60" }, "2026-01").net, egp(4_000));
  const r = one({ ...noEnd, c: "" }, "2026-01");
  assert.deepEqual(r.missing, ["إيجار العميل الشهري", "نهاية عقد العميل"]);
  assert.deepEqual([r.gross, r.net, r.payback], [0, 0, null]);
});
