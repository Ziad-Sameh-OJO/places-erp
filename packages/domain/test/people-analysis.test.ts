import { test } from "node:test";
import assert from "node:assert/strict";
import { analysisMonths, attendanceSummary, averageOf, quarterOfMonth, tasksSummary } from "../src/people-analysis.ts";

test("the months a period touches, across a year, the newest 12 at most", () => {
  assert.deepEqual(analysisMonths("2026-11-15", "2027-02-03"), ["2026-11", "2026-12", "2027-01", "2027-02"]);
  assert.deepEqual(analysisMonths("2026-12-01", "2026-12-31"), ["2026-12"]);
  assert.equal(analysisMonths("2025-01-01", "2026-12-31").length, 12);
  assert.equal(analysisMonths("2025-01-01", "2026-12-31")[0], "2026-01");
  assert.deepEqual(analysisMonths("2026-12-02", "2026-12-01"), []);
});

test("the KPI quarter of a month", () => {
  assert.equal(quarterOfMonth("2026-11"), "2026-Q4");
  assert.equal(quarterOfMonth("2027-01"), "2027-Q1");
  assert.equal(quarterOfMonth("2026-06"), "2026-Q2");
});

test("attendance: ABSENT is an absence (a day off isn't); an Excuse's lateness isn't counted as late", () => {
  const s = attendanceSummary([
    { kind: "CHECKIN", lateMinutes: 20, deduction: 0.25 }, { kind: "CHECKIN", lateMinutes: 0, deduction: 0 },
    { kind: "ABSENT", lateMinutes: 0, deduction: 1 }, { kind: "DAY_OFF", lateMinutes: 0, deduction: 0 },
    { kind: "EXCUSE", lateMinutes: 90, deduction: 0 }, { kind: "FORGOT", lateMinutes: 0, deduction: 0.5 },
  ]);
  assert.deepEqual(s, { days: 6, absent: 1, late: 1, lateMinutes: 20, excuses: 1, forgot: 1, deductionDays: 1.75 });
});

test("tasks: done, done by their day, and past their day still open", () => {
  const s = tasksSummary([
    { status: "done", dueOn: "2026-12-10", doneAt: "2026-12-09" }, { status: "done", dueOn: "2026-12-10", doneAt: "2026-12-12" },
    { status: "todo", dueOn: "2026-12-01", doneAt: null }, { status: "progress", dueOn: "2026-12-30", doneAt: null },
  ], "2026-12-17");
  assert.deepEqual(s, { assigned: 4, done: 2, onTime: 1, overdue: 1 });
});

test("an average skips the months with no figure", () => {
  assert.equal(averageOf([80, null, 90]), 85);
  assert.equal(averageOf([null, null]), null);
});
