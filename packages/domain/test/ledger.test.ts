import { test } from "node:test";
import assert from "node:assert/strict";
import { egp } from "../src/money.ts";
import { balanceOf, breakdown, entryProblem, entryTotals, natureOf, nextChildCode, openingLines, reversalLines, rollUp, autoEntryReason, autoEntryWhy, isAutoEntry } from "../src/ledger.ts";

test("«المصروفات المستحقة» (client 2/12): 211 by parent, each expandable to its people; empty accounts drop out", () => {
  const cr = "cr" as const;
  const accounts = [
    { id: "2", parentId: null, code: "2", name: "الالتزامات", nature: cr },
    { id: "211", parentId: "2", code: "211", name: "مصروفات مستحقة", nature: cr },
    { id: "21101", parentId: "211", code: "21101", name: "مرتبات مستحقة", nature: cr },
    { id: "21102", parentId: "211", code: "21102", name: "ايجار مستحق", nature: cr },
    { id: "21103", parentId: "211", code: "21103", name: "عمولة مبيعات مستحقة", nature: cr },
    { id: "s1", parentId: "21103", code: "2110302", name: "سيلز ٢", nature: cr },
    { id: "s2", parentId: "21103", code: "2110301", name: "سيلز ١", nature: cr },
    { id: "s3", parentId: "21103", code: "2110303", name: "سيلز ٣", nature: cr },
  ];
  // the client's example: «عمولة مبيعات مستحقة 21103 · 365,000»; one salesperson already took 25,000 of his
  const own = new Map([["21101", { debit: 0, credit: egp(120_000) }], ["s1", { debit: 0, credit: egp(240_000) }], ["s2", { debit: egp(25_000), credit: egp(150_000) }]]);
  const r = breakdown(accounts, rollUp(accounts, own), "211");
  assert.equal(r.balance, egp(485_000));
  assert.deepEqual(r.groups.map((g) => [g.code, g.balance]), [["21101", egp(120_000)], ["21103", egp(365_000)]]);
  assert.deepEqual(r.groups[1]!.items.map((i) => [i.code, i.balance]), [["2110301", egp(125_000)], ["2110302", egp(240_000)]]);
  assert.equal(r.groups.reduce((s, g) => s + g.balance, 0), r.balance);
  assert.deepEqual(breakdown(accounts, new Map(), "999"), { balance: 0, groups: [] });
});

// The numbers are the accountant's meeting example (M-07, 4 Nov): a 1,000 EGP buffet voucher from the main treasury,
// and the accountant's chart of accounts (docs/requirements/sources/chart-of-accounts.md).

test("a voucher's entry balances: buffet 1,000 from the main treasury — debit 5203, credit 11101 (M-07 9.5)", () => {
  const lines = [{ accountId: "5203", debit: egp(1_000), credit: 0 }, { accountId: "11101", debit: 0, credit: egp(1_000) }];
  assert.equal(entryProblem(lines), null);
  assert.deepEqual(entryTotals(lines), { debit: egp(1_000), credit: egp(1_000) });
});

test("an entry is refused when it doesn't balance, has one line, or a line is both / neither (M-07 9.5 · 9.13)", () => {
  assert.match(entryProblem([{ accountId: "a", debit: egp(500), credit: 0 }, { accountId: "b", debit: 0, credit: egp(400) }])!, /مش متوازن/);
  assert.match(entryProblem([{ accountId: "a", debit: egp(500), credit: 0 }])!, /سطرين/);
  assert.match(entryProblem([{ accountId: "a", debit: egp(5), credit: egp(5) }, { accountId: "b", debit: 0, credit: 0 }])!, /يا مدين يا دائن/);
  assert.match(entryProblem([{ accountId: "a", debit: -egp(5), credit: 0 }, { accountId: "b", debit: 0, credit: -egp(5) }])!, /موجبة/);
});

test("nature follows the root: assets and expenses debit, liabilities, equity and revenue credit", () => {
  assert.equal(natureOf("11101"), "dr");
  assert.equal(natureOf("5203"), "dr");
  assert.equal(natureOf("231"), "cr");
  assert.equal(natureOf("34"), "cr");
  assert.equal(natureOf("4101"), "cr");
  assert.equal(balanceOf("dr", egp(412_000), egp(1_000)), egp(411_000));
  assert.equal(balanceOf("cr", 0, egp(86_000)), egp(86_000));
});

test("a new sub-account's code follows its parent: a loan under 22 after 221 / 222 is 2201, then 2202 (M-07, 4 Nov)", () => {
  assert.equal(nextChildCode("22", ["221", "222"]), "2201");
  assert.equal(nextChildCode("22", ["221", "222", "2201"]), "2202");
  assert.equal(nextChildCode("5317", ["531701", "531702", "531703"]), "531704");
  assert.equal(nextChildCode("13201", []), "1320101");
  assert.equal(nextChildCode("113", ["11301", "113001", "113002"], 3), "113003"); // 9.12: clients take three digits
});

test("a parent's balance is the sum of its children's; a contra account counts against it (fixed assets 420,000 net)", () => {
  const accounts = [
    { id: "12", parentId: null, nature: "dr" as const },
    { id: "121", parentId: "12", nature: "dr" as const }, // furniture
    { id: "123", parentId: "12", nature: "dr" as const }, // laptops
    { id: "126", parentId: "12", nature: "cr" as const }, // accumulated depreciation
  ];
  const own = new Map([["121", { debit: egp(180_000), credit: 0 }], ["123", { debit: egp(290_000), credit: 0 }], ["126", { debit: 0, credit: egp(50_000) }]]);
  const b = rollUp(accounts, own);
  assert.equal(b.get("126"), egp(50_000));
  assert.equal(b.get("12"), egp(420_000));
});

test("opening balances close against retained earnings so the entry balances (M-07 9.5)", () => {
  const lines = openingLines([
    { accountId: "11101", nature: "dr", amount: egp(412_000) }, // main treasury
    { accountId: "11201", nature: "dr", amount: egp(2_860_000) }, // CIB
    { accountId: "231", nature: "cr", amount: egp(86_000) }, // VAT
    { accountId: "31", nature: "cr", amount: egp(1_500_000) }, // capital
  ], "33");
  assert.equal(entryProblem(lines), null);
  const re = lines.find((l) => l.accountId === "33")!;
  assert.deepEqual(re, { accountId: "33", debit: 0, credit: egp(1_686_000) });
});

test("opening balances in batches: each batch balances on its own and the balances add up (client 29/11 «علي دفعات»)", () => {
  const first = openingLines([{ accountId: "11101", nature: "dr", amount: egp(412_000) }, { accountId: "31", nature: "cr", amount: egp(1_500_000) }], "33");
  const second = openingLines([{ accountId: "11101", nature: "dr", amount: egp(88_000) }, { accountId: "11201", nature: "dr", amount: egp(2_860_000) }], "33");
  assert.equal(entryProblem(first), null);
  assert.equal(entryProblem(second), null);
  const sum = (id: string, nature: "dr" | "cr") => [...first, ...second].filter((l) => l.accountId === id).reduce((s, l) => s + balanceOf(nature, l.debit, l.credit), 0);
  assert.equal(sum("11101", "dr"), egp(500_000));
  assert.equal(sum("11201", "dr"), egp(2_860_000));
  assert.equal(sum("31", "cr"), egp(1_500_000));
  // retained earnings takes both differences: 1,088,000 debit then 2,948,000 credit → 1,860,000 credit
  assert.equal(sum("33", "cr"), egp(1_860_000));
});

test("periods: past months stay open (client 29/11), only a hand close holds (9.8)", async () => {
  const { periodStatus, closedProblem, monthLabel } = await import("../src/index.ts");
  const none = new Map();
  assert.equal(periodStatus("2026-11", none), "open");
  assert.equal(periodStatus("2025-03", none), "open");
  const byHand = new Map([["2026-10", "month" as const], ["2026-11", "quarter" as const]]);
  assert.equal(periodStatus("2026-11", byHand), "quarter");
  assert.equal(closedProblem("2025-03-31", none), null);
  assert.equal(closedProblem("2026-10-31", byHand), "شهر أكتوبر 2026 مقفول · مينفعش تسجّل حركة فيه");
  assert.equal(monthLabel("2026-12"), "ديسمبر 2026");
});

test("year close: the year's profit moves 34 → 33, and 34 then shows only the open year (client 29/11)", async () => {
  const { yearNet, yearCloseLines, yearStatus, rollUp, entryProblem } = await import("../src/index.ts");
  // 2025: revenue 1,000, expenses 300 → profit 700; 2026: revenue 200, expenses 50 → 150
  const y2025 = [{ code: "4101", debit: 0, credit: 1_000_00 }, { code: "5201", debit: 300_00, credit: 0 }, { code: "11101", debit: 700_00, credit: 0 }];
  assert.equal(yearNet(y2025), 700_00);
  assert.equal(yearNet([{ code: "4101", debit: 0, credit: 100_00 }, { code: "5201", debit: 250_00, credit: 0 }]), -150_00);
  const close = yearCloseLines(700_00, "33", "34");
  assert.equal(entryProblem(close), null);
  assert.deepEqual(close, [{ accountId: "34", debit: 700_00, credit: 0 }, { accountId: "33", debit: 0, credit: 700_00 }]);
  assert.deepEqual(yearCloseLines(-150_00, "33", "34"), [{ accountId: "33", debit: 150_00, credit: 0 }, { accountId: "34", debit: 0, credit: 150_00 }]);
  // the live 34: its own lines (the close) + revenue − expenses of all time (1,200 − 350) = 150 = 2026 only; 33 = 700
  const accounts = [{ id: "3", parentId: null, nature: "cr" as const }, { id: "33", parentId: "3", nature: "cr" as const }, { id: "34", parentId: "3", nature: "cr" as const }];
  const b = rollUp(accounts, new Map([["33", { debit: 0, credit: 700_00 }], ["34", { debit: 700_00, credit: 0 }]]));
  assert.equal(b.get("34")! + (1_200_00 - 350_00), 150_00);
  assert.equal(b.get("33"), 700_00);
  assert.equal(yearStatus(700_00, null), "open");
  assert.equal(yearStatus(700_00, 700_00), "closed");
  assert.equal(yearStatus(900_00, 700_00), "stale"); // a 2025 entry edited after the close
});

test("the dollar box: balance = in − out; no more out than it holds (client 29/11)", async () => {
  const { usdBalance, usdMoveProblem } = await import("../src/index.ts");
  const bal = usdBalance([{ direction: "in", amount: 1_000_00 }, { direction: "out", amount: 250_00 }]);
  assert.equal(bal, 750_00);
  assert.equal(usdMoveProblem(bal, { direction: "out", amount: 750_00 }), null);
  assert.equal(usdMoveProblem(bal, { direction: "out", amount: 750_01 }), "رصيد خزنة الدولار مش مكفّي");
  assert.equal(usdMoveProblem(bal, { direction: "in", amount: 0 }), "المبلغ لازم يبقى أكبر من صفر");
});

test("the dollar safe posts dollars × the day's rate in pounds, to the piaster (client 2/12)", async () => {
  const { usdInPounds, usdMoveLines } = await import("../src/index.ts");
  assert.equal(usdInPounds(1_000_00, "50"), 50_000_00); // $1,000 at 50 = 50,000 EGP
  assert.equal(usdInPounds(1_000_00, "48.3512"), 48_351_20);
  assert.equal(usdInPounds(1_23, "47.5"), 58_43); // 58.425 → 58.43 (half up)
  assert.equal(usdInPounds(33_33, "0.0001"), 0); // 0.3333 piasters rounds away
  assert.equal(usdInPounds(9_999_999_99, "9999.9999"), 99_999_998_900_00); // product past 2^53, still exact
  assert.deepEqual(usdMoveLines("in", "usd", "main", 50_000_00), [{ accountId: "usd", debit: 50_000_00, credit: 0 }, { accountId: "main", debit: 0, credit: 50_000_00 }]);
  assert.deepEqual(usdMoveLines("out", "usd", "exp", 10_00), [{ accountId: "exp", debit: 10_00, credit: 0 }, { accountId: "usd", debit: 0, credit: 10_00 }]);
});

test("income statement stages: revenue − commissions − selling − admin − other = net = account 34 (9.7)", async () => {
  const { incomeStatement } = await import("../src/index.ts");
  const leaves = [
    { code: "4101", name: "عمولات تسويق عقاري اداري", value: 500_000_00 }, { code: "4204", name: "ايرادات استشارات عقارية", value: 20_000_00 },
    { code: "5302", name: "عمولة مبيعات", value: 75_000_00 }, { code: "5305", name: "عمولة تيم ليدر", value: 10_000_00 },
    { code: "5307", name: "سبونسر فيسوك", value: 30_000_00 }, { code: "5201", name: "ايجار", value: 60_000_00 }, { code: "5203", name: "بوفيه", value: 5_000_00 },
    { code: "55", name: "اهلاك الاصول الثابتة", value: 12_000_00 },
  ];
  const s = incomeStatement(leaves, [{ code: "54", name: "مصروفات اخري" }, { code: "55", name: "اهلاك الاصول الثابتة" }]);
  assert.equal(s.revenue, 520_000_00);
  assert.equal(s.gross, 435_000_00); // − 85,000 commissions
  assert.equal(s.contribution, 405_000_00); // − 30,000 selling
  assert.equal(s.admin, 65_000_00);
  assert.equal(s.other, 12_000_00);
  assert.equal(s.net, 328_000_00);
  assert.equal(s.net, 520_000_00 - leaves.filter((l) => l.code.startsWith("5")).reduce((t, l) => t + l.value, 0)); // = 4 − 5 = account 34
});

test("9.6: a reversal swaps every line's sides and stays balanced", () => {
  const lines = [{ accountId: "client", debit: egp(100_000), credit: 0 }, { accountId: "revenue", debit: 0, credit: egp(100_000) }];
  const r = reversalLines(lines);
  assert.deepEqual(r, [{ accountId: "client", debit: 0, credit: egp(100_000) }, { accountId: "revenue", debit: egp(100_000), credit: 0 }]);
  assert.equal(entryProblem(r), null);
});

test("client 2/12: only a manual entry or a saved voucher is a person's; every other source is an automatic entry", () => {
  for (const s of ["manual", "voucher"]) assert.equal(isAutoEntry(s), false);
  for (const s of ["deal", "tl-commission", "reversal", "opening", "year-close", "usd", "client-merge"]) assert.equal(isAutoEntry(s), true);
});

test("client 2/12: each automatic entry says why it was made, from its source and the memo the system wrote", () => {
  const r = (source: string, nature: string, memo: string) => autoEntryReason({ source, nature, memo });
  assert.equal(r("deal", "إثبات إيراد عمولة", "عمولة D-413 · مكتب الريادة"), "أول تحصيل على الصفقة · عمولة D-413 · مكتب الريادة");
  assert.equal(r("deal", "تكاليف الصفقة المباشرة", "عمولة اوبريشن وعمولة خارجية على D-413 · مكتب الريادة"), "أول تحصيل على الصفقة · عمولة اوبريشن وعمولة خارجية على D-413 · مكتب الريادة");
  assert.equal(r("deal", "عمولة مبيعات مستحقة", "عمولة السيلز على D-413 · اتحصّلت بالكامل"), "الصفقة اتحصّلت بالكامل · عمولة السيلز على D-413 · اتحصّلت بالكامل");
  assert.equal(r("tl-commission", "عمولة تيم ليدر مستحقة", "عمولة عبدالله سليم (Team Leader) · 2026-11 · شريحة تحقيق الفريق"), "تغيّر تحقيق الفريق · عمولة عبدالله سليم (Team Leader) · 2026-11 · شريحة تحقيق الفريق");
  assert.equal(r("reversal", "عكس إثبات إيراد عمولة", "إلغاء D-413 · مكتب الريادة · عكس JV-12"), "عكس قيد · إلغاء D-413 · مكتب الريادة · عكس JV-12");
  assert.equal(r("opening", "رصيد افتتاحي", "رصيد افتتاحي · بنك مصر"), "رصيد افتتاحي · بنك مصر"); // the memo already says it
  assert.equal(r("year-close", "إقفال سنة", "إقفال سنة 2025 · صافي ربح 100.00 لأرباح مرحلة"), "إقفال السنة · إقفال سنة 2025 · صافي ربح 100.00 لأرباح مرحلة");
  assert.equal(r("usd", "وارد خزنة الدولار", "شراء دولار"), "حركة خزنة الدولار · شراء دولار");
  assert.equal(r("client-merge", "دمج ملفين", ""), "دمج ملفين لنفس العميل");
  assert.equal(r("something-new", "قيد جديد", "x"), "قيد جديد · x"); // a source added later still says its nature
  assert.equal(autoEntryWhy({ source: "deal", nature: "عمولة مبيعات مستحقة" }), "الصفقة اتحصّلت بالكامل"); // the journal's column, without the memo
});
