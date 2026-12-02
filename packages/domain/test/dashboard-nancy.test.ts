import { test } from "node:test";
import assert from "node:assert/strict";
import { attendanceMark, auditLine, isBackOffice } from "../src/dashboard-nancy.ts";
import { DASH_CARDS, NANCY_CARDS, ALL_DASH_CARDS, dashCardsOf, mergeDashLayout } from "../src/dashboard-ahmed.ts";
import { dashboardLayout, opensOnDashboard } from "../src/dashboard.ts";

const day = { kind: null, lateMinutes: 0, onLeave: false, excuse: false, working: true };

test("«حضور النهارده»: the mark of each person today", () => {
  assert.equal(attendanceMark({ ...day, kind: "CHECKIN" }), "present");
  assert.equal(attendanceMark({ ...day, kind: "CHECKIN", lateMinutes: 25 }), "late");
  // late, but with an Excuse asked for today: «Excuse», not «متأخر»
  assert.equal(attendanceMark({ ...day, kind: "CHECKIN", lateMinutes: 25, excuse: true }), "excuse");
  assert.equal(attendanceMark({ ...day, excuse: true }), "excuse"); // before the fingerprint
  assert.equal(attendanceMark({ ...day, kind: "EXCUSE" }), "excuse");
  assert.equal(attendanceMark({ ...day, kind: "VISIT" }), "visit");
  assert.equal(attendanceMark({ ...day, kind: "OUTSIDE_APPROVED" }), "outside");
  assert.equal(attendanceMark({ ...day, kind: "FORGOT" }), "forgot");
  assert.equal(attendanceMark({ ...day, kind: "ABSENT" }), "absent");
  assert.equal(attendanceMark({ ...day, kind: "DAY_OFF" }), "off");
  assert.equal(attendanceMark({ ...day, onLeave: true, kind: "CHECKIN" }), "leave"); // an approved leave first
  assert.equal(attendanceMark(day), "notYet");
  assert.equal(attendanceMark({ ...day, working: false }), "off"); // a Friday or a holiday
});

test("«Team tasks»: the back office by role, never sales or management", () => {
  assert.equal(isBackOffice(["inventory"]), true); // Manar
  assert.equal(isBackOffice(["telesales"]), true); // Hadeer
  assert.equal(isBackOffice(["accountant", "approver"]), true); // Ahmed Ashraf
  assert.equal(isBackOffice(["procurement"]), true); // Mokhtar
  assert.equal(isBackOffice(["officemgr", "approver"]), false); // Nancy herself
  assert.equal(isBackOffice(["tl", "sales"]), false);
  assert.equal(isBackOffice(["sales"]), false);
  assert.equal(isBackOffice(["admin"]), false);
  assert.equal(isBackOffice([]), false);
});

test("«اللوجز»: a line per audit row, with its code or name", () => {
  assert.deepEqual(auditLine({ action: "create", entity: "Unit", after: { code: "U-120", project: "x" } }), { verb: "إضافة", noun: "وحدة", ref: "U-120" });
  assert.deepEqual(auditLine({ action: "update", entity: "Lead", before: { name: "شركة النيل" }, after: { stage: "MEETING" } }), { verb: "تعديل", noun: "ليد", ref: "شركة النيل" });
  assert.deepEqual(auditLine({ action: "reply", entity: "Ticket", after: { number: 40, text: "تمام" } }), { verb: "رد", noun: "تذكرة", ref: "TK-40" });
  // a number that isn't a ticket's isn't a ticket code
  assert.deepEqual(auditLine({ action: "create", entity: "ExcuseRequest", after: { number: 2 } }), { verb: "إضافة", noun: "Excuse", ref: null });
  assert.deepEqual(auditLine({ action: "something-new", entity: "Gizmo", after: null }), { verb: "تحديث", noun: "Gizmo", ref: null });
});

test("client 2/12: Nancy's dashboard — her own cards (no Marketing), attendance first, team tasks second; Ahmed's unchanged", () => {
  const head = { reportsView: true, scope: "all" as const };
  assert.equal(dashboardLayout("nancy", head), "nancy");
  assert.equal(dashboardLayout("nancy", { reportsView: true, scope: "team" }), "role");
  assert.equal(opensOnDashboard("nancy"), true);
  assert.deepEqual(NANCY_CARDS.slice(0, 2), ["attendance", "teamTasks"]);
  assert.ok(!(NANCY_CARDS as readonly string[]).includes("marketing"));
  assert.deepEqual(mergeDashLayout(null, dashCardsOf("nancy")).map((c) => c.id), [...NANCY_CARDS]);
  assert.deepEqual(mergeDashLayout(null, dashCardsOf("ahmed")).map((c) => c.id), [...DASH_CARDS]);
  // a card of the other page is dropped from a saved layout
  assert.ok(!mergeDashLayout([{ id: "attendance" }]).some((c) => c.id === "attendance"));
  assert.ok(!mergeDashLayout([{ id: "marketing" }], NANCY_CARDS).some((c) => c.id === "marketing"));
  assert.equal(new Set(ALL_DASH_CARDS).size, ALL_DASH_CARDS.length);
});
