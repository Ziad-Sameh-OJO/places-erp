import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultFieldRules, fieldAccess, grantsOwnerData, mergeFieldRules, withOwnerData, type FieldMode, type FieldRules } from "../src/fields.ts";

const asRules = (role: string): FieldRules => {
  const r: Record<string, Record<string, FieldMode>> = {};
  for (const { module, field, mode } of defaultFieldRules(role)) (r[module] ??= {})[field] = mode;
  return r;
};

// client 29/11: «منار فقط اللي بتشوف ... وهي بتتحكم في البرميشن مين يشوفها تاني»
test("only Manar (inventory) and the Super Admin give the owners' data", () => {
  assert.equal(grantsOwnerData(["inventory"]), true);
  assert.equal(grantsOwnerData(["admin"]), true);
  for (const r of ["inventory_staff", "resale", "sales", "officemgr"]) assert.equal(grantsOwnerData([r]), false, r);
});

test("Sara (inventory_staff) doesn't see the owner until Manar opens it to her", () => {
  const sara = mergeFieldRules([asRules("inventory_staff")]);
  assert.equal(fieldAccess(sara).mode("inventory", "ownerName"), "hide");
  const opened = fieldAccess(withOwnerData(sara));
  for (const k of ["ownerName", "ownerPhone", "agent"]) assert.equal(opened.mode("inventory", k), "show", k);
});

test("the grant opens the Not Active owner number, and nothing else the matrix hides", () => {
  const rules: FieldRules = { inventory: { ownerPhone: "hide", space: "hide" }, notactive: { number: "read" }, deals: { commission: "hide" } };
  assert.deepEqual(withOwnerData(rules), { inventory: { space: "hide" }, deals: { commission: "hide" } });
});
