import { test } from "node:test";
import assert from "node:assert/strict";
import { CALL_TARGETS, callGoal, callLinesFromTable, callLinesFromText, callOnceKey, callPeriodStart, countedCalls, dayCalls, firstCallOnTime } from "../src/calls.ts";

const cairo = (iso: string) => new Date(`${iso}+02:00`);

test("first call within 30 minutes of arrival (KPI: Hadeer «أول اتصال بالليد خلال 30 دقيقة»)", () => {
  const arrived = cairo("2026-11-04T11:00:00");
  assert.equal(firstCallOnTime(arrived, cairo("2026-11-04T11:30:00")), true); // exactly 30 counts
  assert.equal(firstCallOnTime(arrived, cairo("2026-11-04T11:31:00")), false);
  assert.equal(firstCallOnTime(arrived, null), null); // nobody called yet
  // the campaign's WhatsApp time can be the arrival (requirements «وقت وصول الليد»): same rule
  assert.equal(firstCallOnTime(cairo("2026-11-04T10:50:00"), cairo("2026-11-04T11:10:00")), true);
});

test("call goals: Telesales 100 a day, sales and TLs 50 a week, others none", () => {
  assert.deepEqual(callGoal(["telesales"]), { period: "day", target: 100 });
  assert.deepEqual(callGoal(["sales"]), { period: "week", target: 50 });
  assert.equal(callGoal(["tl", "sales"]), null); // a Team Leader doesn't get it, even one who sells (client, 11 Nov)
  assert.equal(callGoal(["tl"]), null);
  assert.equal(callGoal(["ops"]), null);
  assert.equal(CALL_TARGETS.firstCallMinutes, 30);
});

test("the day starts at Cairo midnight; the week is the last 7 days", () => {
  const now = new Date("2026-11-04T21:30:00Z"); // 23:30 in Cairo
  assert.equal(callPeriodStart({ period: "day", target: 100 }, now).toISOString(), "2026-11-03T22:00:00.000Z");
  assert.equal(callPeriodStart({ period: "week", target: 50 }, now).toISOString(), "2026-10-28T21:30:00.000Z");
});

test("client 2/12 «الكولز»: an action on a row is one call that day; the same row another day counts again", () => {
  const row = { row: "r1" }, other = { row: "r2" }, lead = { lead: "l1" };
  // two actions on the same row the same Cairo day = 1
  assert.equal(countedCalls([{ target: row, at: cairo("2026-12-02T11:00:00") }, { target: row, at: cairo("2026-12-02T18:30:00") }]), 1);
  // another row the same day, and the same row the next day, each count
  assert.equal(countedCalls([{ target: row, at: cairo("2026-12-02T11:00:00") }, { target: other, at: cairo("2026-12-02T11:05:00") }, { target: row, at: cairo("2026-12-03T11:00:00") }]), 3);
  // the day is Cairo's: 22:30 UTC on 2 Dec is already 3 Dec
  assert.equal(callOnceKey(row, new Date("2026-12-02T22:30:00Z")), "row:r1:2026-12-03");
  // a comment on a Draft lead is keyed apart from a row with the same id
  assert.notEqual(callOnceKey(lead, cairo("2026-12-02T11:00:00")), callOnceKey({ row: "l1" }, cairo("2026-12-02T11:00:00")));
  // Telesales keep their typed total: the day is the larger of it and the counted calls
  assert.equal(dayCalls({ entered: 80, logged: 30, telesalesLead: false }), 80);
  assert.equal(dayCalls({ entered: 20, logged: 30, telesalesLead: false }), 30);
});

test("client 2/12 «الكولز»: typed numbers and an Excel sheet become rows (number, name, company), repeats once", () => {
  const typed = callLinesFromText("01001234567, أحمد علي, إعمار\n+20 100 123 4567\nمش رقم\n\n0111-222-3333 - منى");
  assert.deepEqual(typed.rows, [
    { phone: "01001234567", name: "أحمد علي", company: "إعمار" },
    { phone: "01112223333", name: "منى", company: null },
  ]);
  assert.deepEqual(typed.bad, [3]);
  const sheet = callLinesFromTable(["الاسم", "الموبايل", "الشركة"], [{ "الاسم": "سامي", "الموبايل": "01201234567", "الشركة": "سوديك" }, { "الموبايل": "x" }]);
  assert.deepEqual(sheet.rows, [{ phone: "01201234567", name: "سامي", company: "سوديك" }]);
  assert.deepEqual(sheet.bad, [3]);
  // no header that says «number»: the first column holding numbers
  assert.equal(callLinesFromTable(["Client", "Col B"], [{ Client: "Hany", "Col B": "01501234567" }]).rows[0]!.phone, "01501234567");
  assert.deepEqual(callLinesFromTable(["a"], [{ a: "x" }]), { rows: [], bad: [2] });
});

test("client 14/12 · «Added by me»: any of number / name / company; a typed number must be one", async () => {
  const { quickLineProblem } = await import("../src/calls.ts");
  assert.equal(quickLineProblem({ name: "أحمد" }), null);
  assert.equal(quickLineProblem({ company: "إعمار" }), null);
  assert.equal(quickLineProblem({ phone: "01001234567" }), null);
  assert.match(quickLineProblem({ phone: " ", name: "" }) ?? "", /اكتب/);
  assert.match(quickLineProblem({ phone: "abc" }) ?? "", /الرقم/);
});

test("client 14/12 · the date filter is whole Cairo days, either side open", async () => {
  const { callsRange } = await import("../src/calls.ts");
  assert.equal(callsRange(undefined, undefined), null);
  const r = callsRange("2026-12-01", "2026-12-14")!;
  assert.equal(r.gte!.toISOString(), "2026-11-30T22:00:00.000Z"); // Cairo midnight (UTC+2)
  assert.equal(r.lt!.toISOString(), "2026-12-14T22:00:00.000Z"); // the 14th counted whole
  assert.deepEqual(Object.keys(callsRange("2026-12-01", undefined)!), ["gte"]);
  // Egypt's clock changes: the last day ends at the next day's midnight, whatever the day's length
  assert.equal(callsRange(undefined, "2026-10-29")!.lt!.toISOString(), "2026-10-29T22:00:00.000Z"); // 25 hours long: +24h would drop its last hour
  assert.equal(callsRange(undefined, "2026-04-24")!.lt!.toISOString(), "2026-04-24T21:00:00.000Z"); // 23 hours long: +24h would take the 25th's first hour
});

test("client 14/12 · a Team Leader sends a Taken back lead to his own team only; Operations anywhere", async () => {
  const { draftTargetProblem } = await import("../src/calls.ts");
  const tl = { roles: ["tl", "sales"], employeeId: "e-tl" };
  assert.equal(draftTargetProblem(tl, { kind: "person", id: "e-1", teamLeaderId: "e-tl" }), null);
  assert.equal(draftTargetProblem(tl, { kind: "person", id: "e-tl", teamLeaderId: null }), null);
  assert.ok(draftTargetProblem(tl, { kind: "person", id: "e-2", teamLeaderId: "e-other" }));
  assert.ok(draftTargetProblem(tl, { kind: "rotation" }));
  assert.equal(draftTargetProblem(tl, { kind: "keep" }), null);
  assert.equal(draftTargetProblem({ roles: ["ops"], employeeId: "e-h" }, { kind: "person", id: "e-2", teamLeaderId: "e-other" }), null);
  assert.equal(draftTargetProblem({ roles: ["officemgr", "tl"], employeeId: "e-n" }, { kind: "rotation" }), null);
});
