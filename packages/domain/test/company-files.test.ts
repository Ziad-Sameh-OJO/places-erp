import { test } from "node:test";
import assert from "node:assert/strict";
import { audienceProblem, keepsCompanyFiles, seesCompanyFile } from "../src/company-files.ts";

const file = (a: Partial<{ everyone: boolean; roles: string[]; userIds: string[] }>) => ({ everyone: false, roles: [], userIds: [], ...a });

test("client 14/12: Manar, Rahma and the Super Admin keep the company's files; a salesperson doesn't", () => {
  assert.equal(keepsCompanyFiles(["inventory"]), true);
  assert.equal(keepsCompanyFiles(["marketing"]), true);
  assert.equal(keepsCompanyFiles(["admin"]), true);
  assert.equal(keepsCompanyFiles(["sales"]), false);
});

test("client 14/12: a file is seen by everyone, its roles or its people — and always by the keepers", () => {
  const sales = { id: "u-sales", roles: ["sales"] }, tl = { id: "u-tl", roles: ["tl"] };
  assert.equal(seesCompanyFile(file({ everyone: true }), sales), true);
  assert.equal(seesCompanyFile(file({ roles: ["sales"] }), sales), true);
  assert.equal(seesCompanyFile(file({ roles: ["sales"] }), tl), false);
  assert.equal(seesCompanyFile(file({ userIds: ["u-tl"] }), tl), true);
  assert.equal(seesCompanyFile(file({ userIds: ["u-tl"] }), { id: "u-rahma", roles: ["marketing"] }), true);
});

test("client 14/12: a file must say who sees it", () => {
  assert.equal(audienceProblem(file({})), "اختار مين يشوف الملف");
  assert.equal(audienceProblem(file({ roles: ["sales"] })), null);
});
