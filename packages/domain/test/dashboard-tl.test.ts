import { test } from "node:test";
import assert from "node:assert/strict";
import { onTeam, thresholdWarning, thresholdWarnLink, tlIdleSince, TL_IDLE_HOURS } from "../src/dashboard-tl.ts";
import { ALL_DASH_CARDS, TL_CARDS, dashCardsOf, mergeDashLayout } from "../src/dashboard-ahmed.ts";
import { dashboardLayout, opensOnDashboard } from "../src/dashboard.ts";
import { DEFAULT_BANDS } from "../src/kpi.ts";
import { eventByKey } from "../src/notifications.ts";

test("client 2/12: a Team Leader gets his own dashboard unless someone picked another one for him", () => {
  const tl = { reportsView: false, scope: "team" as const, roles: ["tl"] };
  assert.equal(dashboardLayout(null, tl), "tl");
  assert.equal(dashboardLayout("role", tl), "role"); // picked «his role's» on purpose
  assert.equal(dashboardLayout("ahmed", tl), "role"); // a company page needs the whole company's reports
  // «كبرميشن»: given to someone who isn't a TL, he sees his own team (himself only when he leads nobody)
  assert.equal(dashboardLayout("tl", { reportsView: false, scope: "own", roles: ["sales"] }), "tl");
  assert.equal(dashboardLayout(null, { reportsView: false, scope: "own", roles: ["sales"] }), "role");
  // the owners and Nancy keep theirs
  assert.equal(dashboardLayout("ahmed", { reportsView: true, scope: "all", roles: ["admin", "tl"] }), "ahmed");
  assert.equal(dashboardLayout("nancy", { reportsView: true, scope: "all", roles: ["officemgr"] }), "nancy");
  assert.equal(opensOnDashboard("tl"), true);
});

test("client 2/12: the TL's cards — attendance and his approvals first, no money / marketing / purchases", () => {
  assert.deepEqual(TL_CARDS.slice(0, 2), ["attendance", "approvals"]);
  for (const c of ["money", "marketing", "purchases", "income", "advances"]) assert.ok(!(TL_CARDS as readonly string[]).includes(c), c);
  assert.deepEqual(mergeDashLayout(null, dashCardsOf("tl")).map((c) => c.id), [...TL_CARDS]);
  assert.ok(ALL_DASH_CARDS.includes("approvals"));
  assert.equal(new Set(ALL_DASH_CARDS).size, ALL_DASH_CARDS.length);
});

test("client 2/12 «قرّب ياخد Threshold»: under the Threshold band from the middle of the open quarter", () => {
  const q = { quarter: "2026-Q4", open: true };
  assert.equal(thresholdWarning({ ...q, score: 42, today: "2026-11-15" }), true); // the middle: 15 Nov
  assert.equal(thresholdWarning({ ...q, score: 42, today: "2026-11-14" }), false); // too early: every score is low then
  assert.equal(thresholdWarning({ ...q, score: 50, today: "2026-12-02" }), false); // 50% is «cut», not the Threshold
  assert.equal(thresholdWarning({ ...q, score: 49.9, today: "2026-12-02" }), true);
  assert.equal(thresholdWarning({ ...q, open: false, score: 10, today: "2026-12-02" }), false); // a closed quarter already decided
  assert.equal(thresholdWarning({ ...q, score: 55, today: "2026-12-02" }, { ...DEFAULT_BANDS, low: 60 }), true); // the bands from settings
  assert.equal(thresholdWarnLink("e1", "2026-Q4"), "/dashboard?warn=e1&q=2026-Q4");
  assert.equal(eventByKey("kpi.threshold_warn")?.important, true);
});

test("client 2/12: 24 hours without an action, and only his team", () => {
  assert.equal(TL_IDLE_HOURS, 24);
  assert.equal(tlIdleSince(new Date("2026-12-02T12:00:00Z")).toISOString(), "2026-12-01T12:00:00.000Z");
  const team = ["tl1", "s1", "s2"];
  assert.equal(onTeam(team, "s1"), true);
  assert.equal(onTeam(team, "other-team"), false);
  assert.equal(onTeam(team, null), false);
  assert.equal(onTeam([], "s1"), false); // no employee file: no team
});
