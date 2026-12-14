import { test } from "node:test";
import assert from "node:assert/strict";
import { unitName } from "../src/units.ts";

test("Nancy 14/12 · a unit is named by its project and space, the code only when there's no project", () => {
  assert.equal(unitName({ code: "U-1042", project: "Mivida", space: 1800 }), "Mivida · 1,800 m²");
  assert.equal(unitName({ code: "U-1042", project: " ", space: 120 }), "U-1042 · 120 m²");
  assert.equal(unitName({ code: "U-1042", project: "Mivida", space: 0 }), "Mivida");
});
