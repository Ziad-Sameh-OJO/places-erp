import { test } from "node:test";
import assert from "node:assert/strict";
import { approvedStatus, checkDocValues, docField, hasPreparers, preparesDoc, requestStatus, type DocField } from "../src/documents.ts";

// «إيصال استلام نقدية» as the client's first set (2/12): who paid, how much, for what, when, how; a scan optional
const RECEIPT: DocField[] = [
  docField({ id: 1, label: "استلمنا من", kind: "text", required: true }),
  docField({ id: 2, label: "المبلغ", kind: "money", required: true }),
  docField({ id: 3, label: "التاريخ", kind: "date", required: true }),
  docField({ id: 4, label: "طريقة الدفع", kind: "choice", options: ["كاش", "شيك"] }),
  docField({ id: 5, label: "عدد النسخ", kind: "number" }),
  docField({ id: 6, label: "صورة البطاقة", kind: "file" }),
];
const ok = { 1: "شركة المثال", 2: "50,000", 3: "2026-12-02" };

test("a request is checked against its type's boxes: required ones filled, money without its commas, extras dropped", () => {
  assert.deepEqual(checkDocValues(RECEIPT, { ...ok, 4: "كاش", 99: "not a box" }), { values: { 1: "شركة المثال", 2: "50000", 3: "2026-12-02", 4: "كاش" } });
  assert.deepEqual(checkDocValues(RECEIPT, { ...ok, 1: "  " }), { problem: "اكتب «استلمنا من»" });
  assert.deepEqual(checkDocValues(RECEIPT, { 2: "100", 3: "2026-12-02" }), { problem: "اكتب «استلمنا من»" });
});

test("each kind: money and numbers are digits, a day is a real day, a choice is one of its list", () => {
  assert.deepEqual(checkDocValues(RECEIPT, { ...ok, 2: "خمسين ألف" }), { problem: "«المبلغ» لازم يبقى مبلغ بالأرقام" });
  assert.deepEqual(checkDocValues(RECEIPT, { ...ok, 2: "10.555" }), { problem: "«المبلغ» لازم يبقى مبلغ بالأرقام" });
  assert.deepEqual(checkDocValues(RECEIPT, { ...ok, 3: "2026-02-30" }), { problem: "«التاريخ» لازم يبقى تاريخ" });
  assert.deepEqual(checkDocValues(RECEIPT, { ...ok, 3: "2/12/2026" }), { problem: "«التاريخ» لازم يبقى تاريخ" });
  assert.deepEqual(checkDocValues(RECEIPT, { ...ok, 4: "تحويل" }), { problem: "اختار «طريقة الدفع» من القايمة" });
  assert.deepEqual(checkDocValues(RECEIPT, { ...ok, 5: "2 نسخة" }), { problem: "«عدد النسخ» لازم يبقى رقم" });
  assert.ok("values" in checkDocValues(RECEIPT, { ...ok, 5: "2", 6: "cmabc123" }));
});

test("the Word blanks of 25 Nov: optional text, the skipped one never asked; a type with boxes needs one at least", () => {
  const word = [docField({ id: 1, label: "السادة" }), docField({ id: 2, label: "و بعد", skip: true })];
  assert.equal(word[0]!.kind, "text");
  assert.equal(word[0]!.required, false);
  assert.deepEqual(checkDocValues(word, { 2: "ignored" }), { problem: "املا خانة واحدة على الأقل" });
  assert.deepEqual(checkDocValues(word, { 1: "شركة", 2: "ignored" }), { values: { 1: "شركة" } });
  assert.deepEqual(checkDocValues([], {}), { values: {} }); // a type with no boxes (e.g. prepared from scratch)
});

test("who prepares: the roles or people on the type; where a request starts and where an approval sends it", () => {
  const ops = { prepareRoles: ["ops"], prepareUserIds: ["ashraf"] };
  assert.equal(preparesDoc(ops, { id: "heba", roles: ["ops"] }), true);
  assert.equal(preparesDoc(ops, { id: "ashraf", roles: ["accountant"] }), true);
  assert.equal(preparesDoc(ops, { id: "mohsen", roles: ["sales"] }), false);
  assert.equal(hasPreparers({ prepareRoles: [], prepareUserIds: [] }), false);
  assert.equal(requestStatus("approve", true), "pending");
  assert.equal(requestStatus("notify", true), "preparing");
  assert.equal(requestStatus("notify", false), "ready");
  assert.equal(approvedStatus(true), "preparing");
  assert.equal(approvedStatus(false), "approved");
});
