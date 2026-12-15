import { test } from "node:test";
import assert from "node:assert/strict";
import { pdfEnglish } from "../src/pdf-english.ts";

test("client 14/12: the files sent to clients are English only — the areas and finishings by their English name", () => {
  assert.equal(pdfEnglish("التجمع الخامس"), "Fifth Settlement");
  assert.equal(pdfEnglish("الشيخ زايد"), "Sheikh Zayed");
  assert.equal(pdfEnglish("العاصمة الإدارية"), "New Capital");
  assert.equal(pdfEnglish("نص تشطيب"), "Semi finished");
  assert.equal(pdfEnglish("Core & Shell"), "Core & Shell");
  assert.equal(pdfEnglish(null), "");
});

test("client 14/12: anything else Arabic comes out in Latin letters, never in Arabic", () => {
  const out = pdfEnglish("منار أحمد");
  assert.doesNotMatch(out, /[؀-ۿ]/);
  assert.equal(out, "Mnar Ahmd"); // no short vowels in the Arabic: a fallback, the known names have their English one
  assert.equal(pdfEnglish("مبنى ٤"), "Mbna 4");
});
