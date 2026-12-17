import { test } from "node:test";
import assert from "node:assert/strict";
import { addMonths } from "../src/contracts.ts";
import { PLACES_CALENDAR } from "../src/business-time.ts";
import { restedSince, seatDueText, seatsDue, type SeatDueColumn } from "../src/seats-due.ts";

const space: SeatDueColumn = { id: "sp", name: "المساحة", type: "number", fixed: "space" };
const unit: SeatDueColumn = { id: "u", name: "الوحدة", type: "text", fixed: null };
const rent: SeatDueColumn = { id: "r", name: "الإيجار", type: "number", fixed: null };

test("a month later: the 31st becomes the month's last day, and comes back to the 31st after", () => {
  assert.equal(addMonths("2026-01-31", 1), "2026-02-28");
  assert.equal(addMonths("2028-01-31", 1), "2028-02-29");
  assert.equal(addMonths("2026-01-31", 2), "2026-03-31");
  assert.equal(addMonths("2026-11-30", 3), "2027-02-28");
  assert.equal(addMonths("2026-12-15", 12), "2027-12-15");
});

test("«تحصيل كل شهر»: the rent on the 31st is due on 30 Nov, 3 days ahead, with its amount", () => {
  const due: SeatDueColumn = { id: "d", name: "ميعاد الإيجار", type: "date", fixed: null, dueKind: "collect", amountColumnId: "r", repeat: "monthly", alertDays: 7 };
  const items = seatsDue([space, unit, rent, due], [{ id: "row1", cells: { u: "Unit 12", r: "50000", d: "2026-01-31" } }], "2026-11-27");
  assert.deepEqual(items, [{ rowId: "row1", columnId: "d", label: "Unit 12", column: "ميعاد الإيجار", kind: "collect", dueOn: "2026-11-30", daysLeft: 3, amount: "50000" }]);
  assert.equal(seatDueText(items[0]!).replace(/[\u200e\u200f]/g, "").replace(/\s/g, " "), "Seats · هنحصل 50,000.00 ج.م. · Unit 12 · ميعاد الإيجار · ميعاده 30/11"); // formatEGP marks the amount right-to-left
});

test("the window's edges: today and the 7th day ahead count, the 8th doesn't; a payment 7 days late still shows, 8 doesn't", () => {
  const pay: SeatDueColumn = { id: "p", name: "سداد", type: "date", fixed: null, dueKind: "pay" };
  const rows = ["2026-12-02", "2026-12-09", "2026-12-10", "2026-11-25", "2026-11-24"].map((d, i) => ({ id: `r${i}`, cells: { u: `S${i}`, p: d } }));
  const items = seatsDue([unit, pay], rows, "2026-12-02");
  assert.deepEqual(items.map((i) => [i.label, i.daysLeft]), [["S3", -7], ["S0", 0], ["S1", 7]]);
  assert.match(seatDueText(items[0]!), / · فات ميعاده$/);
});

test("«زيادة سنوية»: every year by default, 30 days ahead; a contract that ended isn't shown as late", () => {
  const inc: SeatDueColumn = { id: "i", name: "الزيادة", type: "date", fixed: null, dueKind: "increase" };
  const end: SeatDueColumn = { id: "e", name: "نهاية العقد", type: "date", fixed: null, dueKind: "contractEnd" };
  const items = seatsDue([unit, inc, end], [{ id: "a", cells: { u: "Unit 3", i: "2024-12-20", e: "2026-11-30" } }, { id: "b", cells: { u: "Unit 4", e: "2026-12-31" } }], "2026-12-02");
  assert.deepEqual(items.map((i) => [i.label, i.kind, i.dueOn, i.daysLeft]), [["Unit 3", "increase", "2026-12-20", 18], ["Unit 4", "contractEnd", "2026-12-31", 29]]);
});

test("a date column never set alerts as «تاني» under its name; no text cell = the row's m²", () => {
  const visit: SeatDueColumn = { id: "v", name: "زيارة الصيانة", type: "date", fixed: null };
  const [item] = seatsDue([space, visit], [{ id: "x", cells: { sp: "120", v: "2026-12-05" } }], "2026-12-02");
  assert.equal(item!.kind, "other");
  assert.equal(seatDueText(item!), "Seats · زيارة الصيانة · 120 م² · ميعاده 5/12");
});

test("a recurring date in the future starts on its own day, not before", () => {
  const due: SeatDueColumn = { id: "d", name: "قسط", type: "date", fixed: null, dueKind: "pay", repeat: "quarterly" };
  assert.deepEqual(seatsDue([unit, due], [{ id: "x", cells: { u: "A", d: "2027-01-01" } }], "2026-12-02"), []);
  assert.equal(seatsDue([unit, due], [{ id: "x", cells: { u: "A", d: "2026-09-05" } }], "2026-12-02")[0]!.dueOn, "2026-12-05");
});

test("a contract that ends on a Friday (the job rests) is still told on Saturday, late, once the days off are looked back over", () => {
  const end: SeatDueColumn = { id: "e", name: "نهاية العقد", type: "date", fixed: null, dueKind: "contractEnd" };
  const rows = [{ id: "a", cells: { u: "Unit 5", e: "2026-12-04" } }];
  assert.equal(restedSince("2026-12-05", PLACES_CALENDAR), "2026-12-04"); // Friday off, Thursday worked
  assert.equal(restedSince("2026-12-03", PLACES_CALENDAR), "2026-12-03"); // Wednesday worked: nothing to look back over
  const [item] = seatsDue([unit, end], rows, "2026-12-05", restedSince("2026-12-05", PLACES_CALENDAR));
  assert.deepEqual([item!.kind, item!.dueOn, item!.daysLeft], ["contractEnd", "2026-12-04", -1]);
  assert.match(seatDueText(item!), / · فات ميعاده$/);
  assert.deepEqual(seatsDue([unit, end], rows, "2026-12-05"), []); // the card: a contract that ended isn't shown as late
  assert.deepEqual(seatsDue([unit, end], rows, "2026-12-06", restedSince("2026-12-06", PLACES_CALENDAR)), []); // Sunday: Saturday worked, it's past
});

test("an official holiday on the Thursday before the Friday: both days are looked back over", () => {
  const cal = { ...PLACES_CALENDAR, holidays: new Set(["2026-12-03"]) };
  assert.equal(restedSince("2026-12-05", cal), "2026-12-03");
  const inc: SeatDueColumn = { id: "i", name: "الزيادة", type: "date", fixed: null, dueKind: "increase" };
  const items = seatsDue([unit, inc], [{ id: "a", cells: { u: "Unit 6", i: "2025-12-03" } }], "2026-12-05", restedSince("2026-12-05", cal));
  assert.deepEqual(items.map((i) => [i.dueOn, i.daysLeft]), [["2026-12-03", -2]]);
});
