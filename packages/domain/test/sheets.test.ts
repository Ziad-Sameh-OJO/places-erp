import { test } from "node:test";
import assert from "node:assert/strict";
import { seatTotals } from "../src/sheets.ts";

test("«Seats» on the dashboard: all the m², then Available and Rented; no status = in the total only (client 2/12)", () => {
  assert.deepEqual(seatTotals([
    { space: "120", status: "Rented" },
    { space: "80.5", status: "Available" },
    { space: "50" }, // no status yet
    { status: "Available" }, // no space yet
    {},
  ]), { total: 250.5, available: 80.5, rented: 120 });
  assert.deepEqual(seatTotals([]), { total: 0, available: 0, rented: 0 });
  assert.deepEqual(seatTotals([{ space: "0.1", status: "Rented" }, { space: "0.2", status: "Rented" }]), { total: 0.3, available: 0, rented: 0.3 });
});
