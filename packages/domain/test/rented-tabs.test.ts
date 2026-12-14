import { test } from "node:test";
import assert from "node:assert/strict";
import { rentedTabOf } from "../src/rented-tabs.ts";

const tabs = [{ id: "cairo", areas: ["التجمع الخامس", "القاهرة الجديدة"] }, { id: "zayed", areas: ["الشيخ زايد"] }, { id: "clinic", areas: [] }];

test("client 14/12: a rented unit goes under the tab of its area", () => {
  assert.equal(rentedTabOf({ area: "التجمع الخامس", rentedTabId: null }, tabs), "cairo");
  assert.equal(rentedTabOf({ area: "الشيخ زايد", rentedTabId: null }, tabs), "zayed");
  assert.equal(rentedTabOf({ area: "المعادي", rentedTabId: null }, tabs), null);
});

test("client 14/12: Manar's own pick (Rented Clinic) wins over the area; a removed tab falls back to the area", () => {
  assert.equal(rentedTabOf({ area: "التجمع الخامس", rentedTabId: "clinic" }, tabs), "clinic");
  assert.equal(rentedTabOf({ area: "الشيخ زايد", rentedTabId: "gone" }, tabs), "zayed");
});
