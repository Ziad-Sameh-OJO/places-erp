import { test } from "node:test";
import assert from "node:assert/strict";
import { checklistProgress, localDate, periodKey, weekStart } from "../src/index.ts";

test("client 2/12 · the week runs Saturday to Friday, and starts at Cairo midnight", () => {
  assert.equal(weekStart("2026-12-02"), "2026-11-28"); // Wednesday → the Saturday before
  assert.equal(weekStart("2026-11-28"), "2026-11-28"); // Saturday is its own week's first day
  assert.equal(periodKey("week", "2026-12-04"), "W2026-11-28"); // Friday: still the same week
  assert.equal(periodKey("week", "2026-12-05"), "W2026-12-05"); // Saturday: a new one
  assert.equal(periodKey("week", "2027-01-01"), "W2026-12-26"); // across the year end
  // 22:30 UTC on Friday is already Saturday 00:30 in Cairo: the new week
  assert.equal(periodKey("week", localDate(new Date("2026-12-04T22:30:00Z"))), "W2026-12-05");
});

test("client 2/12 · day, month end, quarter and a one-off list", () => {
  assert.equal(periodKey("day", "2026-12-02"), "2026-12-02");
  assert.equal(periodKey("month", "2026-11-30"), "2026-11");
  assert.equal(periodKey("month", "2026-12-01"), "2026-12");
  assert.equal(periodKey("month", "2028-02-29"), "2028-02");
  assert.equal(periodKey("quarter", "2026-09-30"), "2026-Q3");
  assert.equal(periodKey("quarter", "2026-10-01"), "2026-Q4");
  assert.equal(periodKey("quarter", "2026-12-31"), "2026-Q4");
  assert.equal(periodKey("once", "2026-12-02"), periodKey("once", "2030-01-01")); // never resets
});

test("client 2/12 · «3/5 · 60%»: a tick when ticked, a count when it reached its target", () => {
  const tick = (done: boolean) => ({ kind: "tick" as const, target: null, done, count: 0 });
  const count = (n: number, target: number) => ({ kind: "count" as const, target, done: false, count: n });
  assert.deepEqual(checklistProgress([tick(true), tick(true), count(200, 200), tick(false), count(120, 200)]), { done: 3, total: 5, percent: 60 });
  assert.deepEqual(checklistProgress([count(250, 200)]), { done: 1, total: 1, percent: 100 }); // past the target still counts
  assert.deepEqual(checklistProgress([]), { done: 0, total: 0, percent: 0 });
});
