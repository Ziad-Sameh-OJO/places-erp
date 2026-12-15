import { test } from "node:test";
import assert from "node:assert/strict";
import { holidayAlarm } from "../src/business-time.ts";

test("Nancy 14/12 · a holiday rings a week before and the day before, each once", () => {
  const none = { week: false, day: false };
  assert.equal(holidayAlarm("2027-05-01", "2027-04-20", none), null, "11 days out");
  assert.equal(holidayAlarm("2027-05-01", "2027-04-24", none), "week");
  assert.equal(holidayAlarm("2027-05-01", "2027-04-27", none), "week", "a missed run still owes it");
  assert.equal(holidayAlarm("2027-05-01", "2027-04-27", { week: true, day: false }), null);
  assert.equal(holidayAlarm("2027-05-01", "2027-04-30", { week: true, day: false }), "day");
  assert.equal(holidayAlarm("2027-05-01", "2027-05-01", { week: true, day: false }), "day", "on the day, if the day before was missed");
  assert.equal(holidayAlarm("2027-05-01", "2027-04-30", { week: true, day: true }), null);
  assert.equal(holidayAlarm("2027-05-01", "2027-05-02", none), null, "past");
});
