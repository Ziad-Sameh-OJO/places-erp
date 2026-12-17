import { test } from "node:test";
import assert from "node:assert/strict";
import { FIELDS, defaultFieldRules, fieldAccess, fieldRuleProblem, fieldWithinOwn, mergeFieldRules } from "../src/fields.ts";

test("several roles: the most permissive wins, a role without a rule shows the field", () => {
  const sales = { inventory: { ownerPhone: "hide", pricePerSqm: "hide", commission: "read" } } as const;
  const tl = { inventory: { ownerPhone: "hide", pricePerSqm: "read" } } as const;
  assert.deepEqual(mergeFieldRules([sales, tl]), { inventory: { ownerPhone: "hide", pricePerSqm: "read" } }); // commission: tl shows it
  assert.deepEqual(mergeFieldRules([sales]), { inventory: { ownerPhone: "hide", pricePerSqm: "hide", commission: "read" } });
  assert.deepEqual(mergeFieldRules([]), {});
});

test("a hidden price takes the total and the yield with it; read-only fields are fixed, not hidden", () => {
  const a = fieldAccess({ inventory: { pricePerSqm: "hide", commission: "read", divisible: "hide" } });
  assert.deepEqual([...a.hidden("inventory")].sort(), ["divisible", "minSplit", "pricePerSqm", "splitNote", "total", "totalPrice", "yield"]);
  assert.ok(a.fixed("inventory").has("commission") && !a.hidden("inventory").has("commission"));
  assert.equal(a.mode("inventory", "commission"), "read");
  assert.equal(a.mode("inventory", "floor"), "show");
  assert.equal(a.hidden("leads").size, 0);
});

test("client 2/12 · the lead's e-mail goes with its mobiles: hidden or read only together", () => {
  assert.ok(fieldAccess({ leads: { phones: "hide" } }).hidden("leads").has("email"));
  assert.ok(fieldAccess({ leads: { phones: "read" } }).fixed("leads").has("email"));
  assert.ok(!fieldAccess({}).hidden("leads").has("email"));
});

test("the unit's identity can't be hidden; an unknown field is refused", () => {
  assert.equal(fieldAccess({ inventory: { code: "hide" } }).mode("inventory", "code"), "show");
  assert.match(fieldRuleProblem("inventory", "project", "hide", false) ?? "", /لازم يفضل ظاهر/);
  assert.equal(fieldRuleProblem("inventory", "ownerPhone", "hide", true), null);
  assert.equal(fieldRuleProblem("inventory", "nope", "hide", false), "الحقل ده مش موجود");
});

test("2.36 · the unit's owner and agent are Manar's (Inventory Manager) only: every other role starts with them hidden", () => {
  assert.deepEqual(defaultFieldRules("inventory"), []);
  for (const role of ["admin", "resale", "sales", "marketing", "custom-abc"]) {
    const a = fieldAccess(mergeFieldRules([{ inventory: Object.fromEntries(defaultFieldRules(role).map((r) => [r.field, r.mode])) }]));
    assert.deepEqual([...a.hidden("inventory")].sort(), ["agent", "agentId", "outsideAgentId", "ownerName", "ownerPhone"], role); // client 14/12: an outside agent too
  }
  // Manar's role with another one: the most permissive wins, she still sees them
  assert.equal(mergeFieldRules([{ inventory: { ownerName: "hide" } }, {}]).inventory, undefined);
  // they are entered on a new unit by whoever adds it (write, not read)
  assert.deepEqual(FIELDS.inventory!.filter((f) => f.writeOnCreate).map((f) => f.key), ["ownerName", "ownerPhone", "agent"]);
  assert.equal(fieldRuleProblem("inventory", "ownerPhone", "hide", true), null);
});

test("client 14/12: a person's own field exception wins over their roles, both ways; the unit's identity stays shown", async () => {
  const { withPersonFields } = await import("../src/fields.ts");
  const roles = { inventory: { ownerPhone: "hide", commission: "read" } } as const;
  const person = { inventory: { ownerPhone: "show", space: "hide", code: "hide" } } as const;
  const out = withPersonFields(roles, person);
  assert.equal(out.inventory?.ownerPhone, undefined); // opened for her though the role hides it
  assert.equal(out.inventory?.space, "hide"); // hidden from her only
  assert.equal(out.inventory?.commission, "read"); // not named: the role's
  assert.equal(out.inventory?.code, undefined); // locked
  assert.deepEqual(withPersonFields(roles, {}), roles);
});

test("M-09 4.1 · the Operations Head opens a field for his team only as far as it's open for him", () => {
  assert.ok(fieldWithinOwn("show", "show") && fieldWithinOwn("show", "hide") && fieldWithinOwn("read", "read") && fieldWithinOwn("hide", "hide"));
  assert.ok(!fieldWithinOwn("read", "show"));
  assert.ok(!fieldWithinOwn("hide", "read") && !fieldWithinOwn("hide", "show"));
});
