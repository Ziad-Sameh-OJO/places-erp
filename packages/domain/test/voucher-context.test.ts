import { test } from "node:test";
import assert from "node:assert/strict";
import { groupMoney, moneyCaret, parseMoneyInput } from "../src/money-input.ts";
import { accountWithParents, parentsByCode } from "../src/chart-path.ts";

test("client 2/12: money typed with separators, Arabic digits or junk keeps a plain decimal string", () => {
  assert.equal(parseMoneyInput("1,100,000"), "1100000");
  assert.equal(parseMoneyInput("١٬١٠٠٬٠٠٠٫٥"), "1100000.5");
  assert.equal(parseMoneyInput("۲۵۰۰"), "2500");
  assert.equal(parseMoneyInput("12.345.6"), "12.34");
  assert.equal(parseMoneyInput("12."), "12.");
  assert.equal(parseMoneyInput("abc 750"), "750");
  assert.equal(parseMoneyInput(""), "");
});

test("client 2/12: the shown value is grouped by thousands, decimals untouched", () => {
  assert.equal(groupMoney("1100000"), "1,100,000");
  assert.equal(groupMoney("1100000.50"), "1,100,000.50");
  assert.equal(groupMoney("999"), "999");
  assert.equal(groupMoney("1000."), "1,000.");
  assert.equal(groupMoney(""), "");
});

test("client 2/12: the caret stays after the same digits once the commas move", () => {
  // typing the 4th digit of «1000»: 4 digits before the caret → after «1,000»
  assert.equal(moneyCaret("1,000", 4), 5);
  assert.equal(moneyCaret("1,000", 1), 1);
  assert.equal(moneyCaret("1,100,000", 2), 3);
  assert.equal(moneyCaret("12", 0), 0);
});

test("client 2/12: an account shows under its parents, nearest two, codes kept", () => {
  const roots = [{ code: "2", name: "الخصوم", children: [{ code: "21", name: "الخصوم المتداولة", children: [
    { code: "21103", name: "عمولة مبيعات مستحقة", children: [{ code: "2110301", name: "عبدالله سليم", children: [] }] },
  ] }] }];
  const parents = parentsByCode(roots);
  assert.equal(accountWithParents({ code: "2110301", name: "عبدالله سليم" }, parents), "21 الخصوم المتداولة › 21103 عمولة مبيعات مستحقة › 2110301 عبدالله سليم");
  assert.equal(accountWithParents({ code: "2", name: "الخصوم" }, parents), "2 الخصوم");
  assert.equal(accountWithParents({ code: "9", name: "مش في الشجرة" }, parents), "9 مش في الشجرة");
  assert.equal(accountWithParents({ code: "21103", name: "x" }, parentsByCode(roots, 1), (s) => `[${s}]`), "21 [الخصوم المتداولة] › 21103 [x]");
});
