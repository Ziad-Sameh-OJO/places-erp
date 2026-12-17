/** M-05 · leaves: days, balances, sick after return with a document, the 24 / 48-hour chase (3.2: 21 days, 5 used → 16). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { daysWithin, decisionTurn, leaveChase, leaveDays, leaveProblem } from "../src/index.ts";

test("days: Fridays and Saturdays inside a leave don't count (client 29/11)", () => {
  assert.equal(leaveDays("2026-12-03", "2026-12-06"), 2); // Thu → Sun: Thu + Sun
  assert.equal(leaveDays("2026-11-10", "2026-11-14"), 3); // Tue → Sat: Tue, Wed, Thu
  assert.equal(leaveDays("2026-11-10", "2026-11-10"), 1);
  assert.equal(leaveDays("2026-11-13", "2026-11-14"), 0); // a Friday and a Saturday only
  // Tue 10 → Thu 26 = 17 calendar days − 2 Fridays − 2 Saturdays = 13
  const ask = { type: "سنوية", from: "2026-11-10", to: "2026-11-26", today: "2026-11-05", left: 12, hasDocument: false };
  assert.equal(leaveProblem(ask), "الرصيد 12 يوم بس");
  assert.equal(leaveProblem({ ...ask, to: "2026-11-25" }), null); // 12
});

test("nobody decides their own request; HR's own goes to the Office Manager in one step (client 29/11)", () => {
  const hr = { id: "basant", hr: true, officeManager: false }, nancy = { id: "nancy", hr: false, officeManager: true }, tl = { id: "tl", hr: false, officeManager: false };
  const hrOwn = { stage: "tl" as const, ownerUserId: "basant", ownerIsHr: true, tlUserId: null };
  assert.equal(decisionTurn(hrOwn, hr), null);
  assert.equal(decisionTurn(hrOwn, nancy), "office");
  assert.equal(decisionTurn({ ...hrOwn, stage: "hr" }, nancy), null);
  const sales = { stage: "tl" as const, ownerUserId: "sales", ownerIsHr: false, tlUserId: "tl" };
  assert.equal(decisionTurn(sales, tl), "tl");
  assert.equal(decisionTurn(sales, hr), null);
  assert.equal(decisionTurn(sales, nancy), null);
  assert.equal(decisionTurn({ ...sales, stage: "hr" }, hr), "hr");
  assert.equal(decisionTurn({ ...sales, tlUserId: null }, hr), "tl");
  assert.equal(decisionTurn({ ...sales, ownerUserId: "tl", stage: "hr" }, { ...tl, hr: true }), null); // an HR-approver deciding his own
  assert.equal(decisionTurn({ ...sales, stage: null }, hr), null);
});

test("annual before the leave; sick after return with a document", () => {
  assert.equal(leaveProblem({ type: "سنوية", from: "2026-11-01", to: "2026-11-02", today: "2026-11-05", left: 21, hasDocument: false }), "الطلب بيتعمل قبل الإجازة");
  assert.equal(leaveProblem({ type: "مرضية", from: "2026-11-01", to: "2026-11-02", today: "2026-11-05", left: 15, hasDocument: false }), "الإجازة مرضية بتتسجّل بمستند");
  assert.equal(leaveProblem({ type: "مرضية", from: "2026-11-01", to: "2026-11-02", today: "2026-11-05", left: 15, hasDocument: true }), null);
  assert.equal(leaveProblem({ type: "سنوية", from: "2026-11-09", to: "2026-11-08", today: "2026-11-05", left: 21, hasDocument: false }), "«من» لازم تبقى قبل «لحد»");
});

test("chase: remind at 24 hours, escalate at 48, each once", () => {
  const sent = new Date("2026-11-04T10:00:00Z");
  assert.equal(leaveChase(sent, new Date("2026-11-05T09:00:00Z"), { reminded: false, escalated: false }), null);
  assert.equal(leaveChase(sent, new Date("2026-11-05T10:00:00Z"), { reminded: false, escalated: false }), "remind");
  assert.equal(leaveChase(sent, new Date("2026-11-05T20:00:00Z"), { reminded: true, escalated: false }), null);
  assert.equal(leaveChase(sent, new Date("2026-11-06T10:00:00Z"), { reminded: true, escalated: false }), "escalate");
  assert.equal(leaveChase(sent, new Date("2026-11-07T10:00:00Z"), { reminded: true, escalated: true }), null);
});

test("the monthly report counts only the month's days", () => {
  assert.equal(daysWithin("2026-10-29", "2026-11-03", "2026-11-01", "2026-11-30"), 3);
  assert.equal(daysWithin("2026-12-01", "2026-12-03", "2026-11-01", "2026-11-30"), 0);
  assert.equal(daysWithin("2026-11-26", "2026-12-02", "2026-11-01", "2026-11-30"), 3); // Thu 26, Sun 29, Mon 30 (Fri 27, Sat 28 off)
});

test("client 14/12 · an official holiday inside a leave is a day off for everyone: it doesn't come off the balance", () => {
  // Sun 3 → Thu 7 Jan 2027 = 5 working days; Thu 7 Jan (Coptic Christmas) is a holiday → 4
  assert.equal(leaveDays("2027-01-03", "2027-01-07", [{ from: "2027-01-07", to: "2027-01-07" }]), 4);
  // Eid 10–12 Mar 2027 (Wed → Fri): Wed and Thu off the count, Fri is off anyway
  assert.equal(leaveDays("2027-03-07", "2027-03-11", [{ from: "2027-03-10", to: "2027-03-12" }]), 3);
  assert.equal(leaveProblem({ type: "اعتيادي", from: "2027-01-03", to: "2027-01-07", today: "2027-01-01", left: 4, hasDocument: false, holidays: [{ from: "2027-01-07", to: "2027-01-07" }] }), null);
});

test("client 14/12 · the report's period column counts a leave over a holiday as its own total does", () => {
  const xmas = [{ from: "2027-01-07", to: "2027-01-07" }];
  // Tue 29 Dec 2026 → Thu 7 Jan 2027, January only: Sun 3 → Thu 7 = 5 working days, Thu 7 Jan a holiday → 4
  assert.equal(daysWithin("2026-12-29", "2027-01-07", "2027-01-01", "2027-01-31", xmas), 4);
  assert.equal(daysWithin("2027-01-03", "2027-01-07", "2027-01-01", "2027-01-31", xmas), leaveDays("2027-01-03", "2027-01-07", xmas));
  // a holiday outside the period changes nothing in it
  assert.equal(daysWithin("2026-12-29", "2027-01-07", "2026-12-01", "2026-12-31", xmas), 3); // Tue 29, Wed 30, Thu 31
});
