import { test } from "node:test";
import assert from "node:assert/strict";
import { ACTIONS, MODULES, effectiveGrants, type RolePolicy } from "../src/permissions.ts";
import { PARTS, PART_GROUPS, partAccess, siblingsOf, unknownParts, type RoleParts } from "../src/parts.ts";

const role = (modules: RolePolicy["modules"], closed: string[] = []): RoleParts => ({ scope: "own", modules, closed: new Set(closed) });

test("the catalog: unique keys without dots, both names, a known group and action on every part", () => {
  for (const m of MODULES) {
    const keys = PARTS[m].map((p) => p.key);
    assert.equal(new Set(keys).size, keys.length, `${m}: a key is twice`);
    for (const p of PARTS[m]) {
      assert.match(p.key, /^[a-zA-Z]+$/, `${m}.${p.key}: a key is letters only`);
      assert.ok(p.ar.trim(), `${m}.${p.key}: no Arabic name`);
      assert.ok(p.en.trim() && !/[؀-ۿ]/.test(p.en), `${m}.${p.key}: no English name`);
      assert.ok(!p.in || PART_GROUPS[m][p.in], `${m}.${p.key}: group «${p.in}» has no name`);
      assert.ok(!p.needs || ACTIONS.includes(p.needs), `${m}.${p.key}: unknown action`);
      assert.ok(!p.of || MODULES.includes(p.of), `${m}.${p.key}: unknown module`);
    }
  }
  assert.equal(PARTS.contracts.length, 0); // cancelled (client 14/12)
});

test("no rule: a role keeps everything its actions open today (nothing changes until the admin closes a part)", () => {
  const sales = role({ leads: ["view", "create", "edit"], deals: ["view", "create"] });
  const parts = partAccess(effectiveGrants([sales]), [sales]);
  assert.ok(parts.open("leads", "tabBrokers"));
  assert.ok(parts.open("leads", "btnEditData")); // edit
  assert.ok(parts.open("leads", "btnRecordDeal")); // deals: create
  assert.ok(!parts.open("leads", "btnExport")); // no export: the part rides on its action
  assert.ok(!parts.open("leads", "tabTrash")); // no delete
  assert.ok(!parts.open("leads", "nope")); // an unknown part is closed
});

test("a closed part: gone for the role, its siblings stay (Nancy 16/12: every tab and button on its own)", () => {
  const sales = role({ leads: ["view", "edit"] }, ["leads.tabBrokers", "leads.btnEditData"]);
  const parts = partAccess(effectiveGrants([sales]), [sales]);
  assert.ok(!parts.open("leads", "tabBrokers"));
  assert.ok(parts.open("leads", "tabLeads"));
  assert.ok(!parts.open("leads", "btnEditData"));
  assert.ok(parts.open("leads", "btnStage"));
  assert.ok(!parts.openIn("leads").includes("tabBrokers"));
});

test("several roles (Q48): one role that gives the part is enough; a role without the page closes nothing", () => {
  const sales = role({ leads: ["view", "edit"] }, ["leads.tabBrokers"]);
  const tl = role({ leads: ["view"] });
  const hr = role({ hr: ["view"] }, ["leads.tabBrokers"]); // a stray rule on a page the role doesn't have
  assert.ok(partAccess(effectiveGrants([sales, tl]), [sales, tl]).open("leads", "tabBrokers"));
  assert.ok(!partAccess(effectiveGrants([sales, hr]), [sales, hr]).open("leads", "tabBrokers"));
  // an edit part: only roles with «edit» decide it
  const tlClosing = role({ leads: ["view"] }, ["leads.btnEditData"]);
  assert.ok(partAccess(effectiveGrants([sales, tlClosing]), [sales, tlClosing]).open("leads", "btnEditData"));
});

test("the person's own exception beats the roles, both ways, but never opens a closed action", () => {
  const sales = role({ leads: ["view", "edit"] }, ["leads.tabBrokers"]);
  const g = effectiveGrants([sales]);
  assert.ok(partAccess(g, [sales], new Map([["leads.tabBrokers", true]])).open("leads", "tabBrokers"));
  assert.ok(!partAccess(g, [sales], new Map([["leads.tabLeads", false]])).open("leads", "tabLeads"));
  assert.ok(!partAccess(g, [sales], new Map([["leads.btnExport", true]])).open("leads", "btnExport")); // no export action
});

test("a part riding on another page needs that page's action (Dashboard cards, Done Deal on leads)", () => {
  const r = role({ home: ["view"], leads: ["view"] });
  const parts = partAccess(effectiveGrants([r]), [r]);
  assert.ok(parts.open("home", "dashLeads"));
  assert.ok(!parts.open("home", "dashMoney")); // finance: view
  assert.ok(!parts.open("leads", "btnDoneDeal")); // deals: create
});

test("switching one part on by name: the other parts on the same action start closed", () => {
  const sib = siblingsOf("leads", "btnExport");
  assert.ok(sib.includes("companiesExport"));
  assert.ok(!sib.includes("btnExport"));
  assert.ok(!sib.includes("btnImport")); // another action
  assert.ok(!siblingsOf("leads", "btnDoneDeal").includes("btnNew")); // deals: create isn't leads: create
  assert.deepEqual(unknownParts("leads", ["tabLeads", "tabX"]), ["tabX"]);
});

test("a rule closes a part by name even for someone who sees it without its action (a TL's Dashboard cards)", () => {
  const tl = role({ home: ["view"] }, ["home.dashTeams"]); // the TL page shows team cards without «leads: view»
  const parts = partAccess(effectiveGrants([tl]), [tl]);
  assert.ok(parts.shut("home", "dashTeams"));
  assert.ok(!parts.shut("home", "dashLeads")); // no rule: unchanged
  assert.ok(!partAccess(effectiveGrants([tl]), [tl], new Map([["home.dashTeams", true]])).shut("home", "dashTeams"));
  assert.ok(partAccess(effectiveGrants([tl]), [tl], new Map([["home.dashLeads", false]])).shut("home", "dashLeads"));
});
