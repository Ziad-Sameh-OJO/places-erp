import { test } from "node:test";
import assert from "node:assert/strict";
import { contractEndingWindow, keepsCompaniesSheet, listedCategory } from "../src/companies.ts";

test("M-01 2.1: Telesales, the admin and the Office Manager (Nancy 16/12) keep the companies sheet; a salesperson or Operations don't", () => {
  assert.equal(keepsCompaniesSheet(["telesales"]), true);
  assert.equal(keepsCompaniesSheet(["admin"]), true);
  assert.equal(keepsCompaniesSheet(["officemgr"]), true);
  assert.equal(keepsCompaniesSheet(["sales"]), false);
  assert.equal(keepsCompaniesSheet(["ops"]), false);
});

test("1.21: the contract-ending report covers today to today + 90 days, both included (demo «خلال 90 يوم»)", () => {
  assert.deepEqual(contractEndingWindow("2026-11-05"), { from: "2026-11-05", to: "2027-02-03" });
  assert.deepEqual(contractEndingWindow("2026-12-31", 1), { from: "2026-12-31", to: "2027-01-01" });
});

test("M-01 · the archive's category is the settings list's, spelled as the list spells it; anything else isn't a category", () => {
  const list = ["banks", "Developer", "استشارات مالية"];
  assert.equal(listedCategory(" BANKS ", list), "banks");
  assert.equal(listedCategory("developer", list), "Developer");
  assert.equal(listedCategory("استشارات مالية", list), "استشارات مالية");
  assert.equal(listedCategory("bank", list), null);
});
