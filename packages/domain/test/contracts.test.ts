import { test } from "node:test";
import assert from "node:assert/strict";
import { egp, formatUSD } from "../src/money.ts";
import { agingBuckets, addMonths, atRate, expired, gracePeriod, planValue, renewalBudget, rentEndsOn, rentPlan, rentProblem, salePlan, saleProblem, yearlyRents, respread, terminationProblem, endingSoon, installmentAlerts, installmentPlan, installmentState, nextYearValue, paymentProblem, renewalAlert } from "../src/contracts.ts";

test("M-11 2.3: a payment is more than zero, no more than what's left, not dated after today", () => {
  const p = (amount: number, owed: number, on = "2026-11-05") => paymentProblem(egp(amount), egp(owed), on, "2026-11-05");
  assert.equal(p(4_000, 10_000), null); // part of it: Partially Paid
  assert.equal(p(10_000, 10_000), null);
  assert.equal(p(10_000.01, 10_000), "المبلغ أكبر من الباقي على القسط");
  assert.equal(p(0, 10_000), "المبلغ لازم يبقى أكبر من صفر");
  assert.equal(p(1, 0), "القسط ده اتدفع بالكامل");
  assert.equal(p(1, 10, "2026-11-06"), "مينفعش تاريخ بعد النهارده");
});

test("M-11 2.4 · 7.1: reminder 3 days before, late the day after, escalation at 7 days late; each once", () => {
  const a = (due: string, sent: string[] = []) => installmentAlerts(due, "2026-11-05", sent);
  assert.deepEqual(a("2026-11-09"), []); // 4 days ahead
  assert.deepEqual(a("2026-11-08"), ["reminder"]);
  assert.deepEqual(a("2026-11-05"), ["reminder"]); // due today: not late yet
  assert.deepEqual(a("2026-11-08", ["reminder"]), []);
  assert.deepEqual(a("2026-11-04", ["reminder"]), ["late"]);
  assert.deepEqual(a("2026-11-04"), ["late"]); // the reminder missed (a Friday) isn't sent after the day
  assert.deepEqual(a("2026-10-30", ["reminder", "late"]), []); // 6 days late
  assert.deepEqual(a("2026-10-29", ["reminder", "late"]), ["escalated"]); // 7.1 «قسط اتأخر 7 أيام → تصعيد للإدارة»
  assert.deepEqual(a("2026-10-01"), ["late", "escalated"]);
  assert.deepEqual(a("2026-10-01", ["late", "escalated"]), []);
  // M-11 3.2: an ended or terminated contract still owes its arrears: late and escalated, never reminded
  assert.deepEqual(installmentAlerts("2026-10-01", "2026-11-05", [], false), ["late", "escalated"]);
  assert.deepEqual(installmentAlerts("2026-11-08", "2026-11-05", [], false), []);
});

test("M-11 2.4 · 7.1: renewal alerts at 90, 60 and 30 days, each once; a late look sends only the nearest", () => {
  assert.equal(renewalAlert("2027-02-04", "2026-11-05", []), null); // 91 days left
  assert.deepEqual(renewalAlert("2027-02-03", "2026-11-05", []), { days: 90, mark: [90] });
  assert.equal(renewalAlert("2027-02-03", "2026-11-05", [90]), null); // already told
  assert.deepEqual(renewalAlert("2027-01-04", "2026-11-05", [90]), { days: 60, mark: [90, 60] });
  assert.deepEqual(renewalAlert("2026-12-01", "2026-11-05", []), { days: 30, mark: [90, 60, 30] }); // uploaded late: one alert
  assert.equal(renewalAlert("2026-11-04", "2026-11-05", []), null); // over
});

test("M-11 3.2: installment = value ÷ count, one every n months, adds back up to the value", () => {
  const plan = installmentPlan(egp(100_000), "2026-11-01", 3, 4);
  assert.deepEqual(plan.map((x) => x.dueOn), ["2026-11-01", "2027-03-01", "2027-07-01"]);
  assert.deepEqual(plan.map((x) => x.amount), [egp(33_333.34), egp(33_333.33), egp(33_333.33)]);
  assert.equal(plan.reduce((s, x) => s + x.amount, 0), egp(100_000));
});

test("months: the 31st falls on the month's last day", () => {
  assert.equal(addMonths("2026-01-31", 1), "2026-02-28");
  assert.equal(addMonths("2026-12-15", 3), "2027-03-15");
});

// client 29/11 (Nancy): signed 1/1/2027, rent from 1/3/2027, 7 years, 10,000 a month paid every 3 months, 2 months
// in advance, 2 months' deposit, +10% years 2–4 and +15% years 5–7
const rent = {
  signedOn: "2027-01-01", startsOn: "2027-03-01", months: 84, monthlyRent: egp(10_000), everyMonths: 3, advanceMonths: 2, depositMonths: 2,
  escalations: [{ from: 2, to: 4, percent: 10 }, { from: 5, to: 7, percent: 15 }],
};

test("client 29/11 · rent: grace period, end date and each year's rent compounding by its range", () => {
  assert.deepEqual(gracePeriod(rent.signedOn, rent.startsOn), { months: 2, days: 0 });
  assert.deepEqual(gracePeriod("2027-01-01", "2027-02-15"), { months: 1, days: 14 });
  assert.deepEqual(gracePeriod("2027-01-01", "2027-01-01"), { months: 0, days: 0 });
  assert.equal(rentEndsOn(rent.startsOn, rent.months), "2034-02-28");
  assert.deepEqual(yearlyRents(rent), [egp(10_000), egp(11_000), egp(12_100), egp(13_310), egp(15_306.5), egp(17_602.48), egp(20_242.85)]);
  assert.deepEqual(yearlyRents({ ...rent, escalations: [{ from: 3, to: 3, percent: 10 }] }).slice(0, 4), [egp(10_000), egp(10_000), egp(11_000), egp(11_000)]); // years not covered: 0%
});

test("client 29/11 · rent table: advance and deposit at signing, then every 3 months from the months the advance doesn't cover", () => {
  const plan = rentPlan(rent);
  assert.deepEqual(plan.slice(0, 6), [
    { kind: "advance", dueOn: "2027-01-01", amount: egp(20_000) }, // months 1–2
    { kind: "deposit", dueOn: "2027-01-01", amount: egp(20_000) }, // 2 × 10,000, held till the end
    { kind: "installment", dueOn: "2027-05-01", amount: egp(30_000) }, // months 3–5
    { kind: "installment", dueOn: "2027-08-01", amount: egp(30_000) },
    { kind: "installment", dueOn: "2027-11-01", amount: egp(30_000) },
    { kind: "installment", dueOn: "2028-02-01", amount: egp(32_000) }, // month 12 at 10,000 + months 13–14 at 11,000
  ]);
  assert.deepEqual(plan.at(-1), { kind: "installment", dueOn: "2034-02-01", amount: egp(20_242.85) }); // the last month alone
  assert.equal(plan.length, 30); // advance + deposit + 28 installments over the 82 months left
  assert.equal(planValue(plan), egp(1_194_741.96)); // 12 × each year's rent; the deposit isn't rent
  // monthly, no advance, no deposit: one line a month of the year's rent
  const simple = rentPlan({ ...rent, months: 12, everyMonths: 1, advanceMonths: 0, depositMonths: 0, escalations: [] });
  assert.deepEqual([simple.length, simple[0], planValue(simple)], [12, { kind: "installment", dueOn: "2027-03-01", amount: egp(10_000) }, egp(120_000)]);
});

test("client 29/11 · rent checks: rent, duration, dates, year ranges inside the duration and not overlapping", () => {
  assert.equal(rentProblem(rent), null);
  assert.equal(rentProblem({ ...rent, monthlyRent: 0 }), "القيمة الإيجارية لازم تبقى أكبر من صفر");
  assert.equal(rentProblem({ ...rent, months: 0 }), "مدة العقد شهر على الأقل");
  assert.equal(rentProblem({ ...rent, startsOn: "2026-12-31" }), "بداية العقد لازم تبقى يوم الإمضاء أو بعده");
  assert.equal(rentProblem({ ...rent, advanceMonths: 85 }), "شهور المقدم أكتر من مدة العقد");
  assert.equal(rentProblem({ ...rent, escalations: [{ from: 2, to: 8, percent: 10 }] }), "سنين الزيادة لازم تبقى جوه مدة العقد");
  assert.equal(rentProblem({ ...rent, escalations: [{ from: 1, to: 2, percent: 10 }] }), "الزيادة بتبدأ من السنة التانية، و«لسنة» مش قبل «من سنة»");
  assert.equal(rentProblem({ ...rent, escalations: [{ from: 2, to: 4, percent: 10 }, { from: 4, to: 7, percent: 15 }] }), "سنين الزيادة متداخلة");
  assert.equal(rentProblem({ ...rent, escalations: [{ from: 2, to: 4, percent: 101 }] }), "الزيادة السنوية بين 0 و 100%");
});

test("client 29/11 · sale (RECA's proposal): down payment at signing, the rest in equal installments after it — or cash", () => {
  const sale = { signedOn: "2027-01-01", price: egp(3_000_000), cash: false, downPayment: egp(600_000), count: 8, everyMonths: 3 };
  const plan = salePlan(sale);
  assert.deepEqual(plan[0], { kind: "down", dueOn: "2027-01-01", amount: egp(600_000) });
  assert.deepEqual(plan.slice(1).map((l) => [l.dueOn, l.amount]), [
    ["2027-04-01", egp(300_000)], ["2027-07-01", egp(300_000)], ["2027-10-01", egp(300_000)], ["2028-01-01", egp(300_000)],
    ["2028-04-01", egp(300_000)], ["2028-07-01", egp(300_000)], ["2028-10-01", egp(300_000)], ["2029-01-01", egp(300_000)],
  ]);
  assert.equal(planValue(plan), egp(3_000_000));
  assert.deepEqual(salePlan({ ...sale, cash: true }), [{ kind: "installment", dueOn: "2027-01-01", amount: egp(3_000_000) }]);
  assert.equal(saleProblem(sale), null);
  assert.equal(saleProblem({ ...sale, downPayment: egp(3_000_000) }), "المقدم لازم يبقى أقل من سعر البيع");
  assert.equal(saleProblem({ ...sale, count: 0 }), "عدد الأقساط من 1 لـ 120");
  assert.equal(saleProblem({ ...sale, price: 0 }), "سعر البيع لازم يبقى أكبر من صفر");
  assert.equal(saleProblem({ ...sale, cash: true, count: 0 }), null);
});

test("M-11 7.1 · client 29/11: the renewal budget is the year after the rent's last, by its ranges; old contracts value × (1 + %)", () => {
  const wire = (over: object = {}) => ({ kind: "rent", years: 7, months: 0, monthlyRent: "10000", escalations: [{ from: 2, to: 4, percent: 10 }, { from: 5, to: 7, percent: 15 }], ...over });
  // Nancy's contract: no range covers year 8, so year 7's rent: 20,242.85 × 12
  assert.equal(renewalBudget({ value: egp(1_194_741.96), escalation: 0, terms: wire() }), egp(242_914.2));
  // a range that covers the year after: 10,000 × 1.10 × 12
  assert.equal(renewalBudget({ value: egp(120_000), escalation: 0, terms: wire({ years: 2, escalations: [{ from: 3, to: 3, percent: 10 }] }) }), egp(132_000));
  assert.equal(renewalBudget({ value: egp(120_000), escalation: 0, terms: wire({ years: 1, escalations: [] }) }), egp(120_000));
  // before requests: the value and its single yearly increase
  assert.equal(renewalBudget({ value: egp(120_000), escalation: 10, terms: null }), egp(132_000));
  assert.equal(renewalBudget({ value: egp(300_000), escalation: 0, terms: { kind: "sale", price: "300000" } }), egp(300_000));
});

test("client 29/11: a dollar payment in pounds at the day's rate", () => {
  assert.equal(atRate(egp(1_000), "48.75"), egp(48_750));
  assert.equal(atRate(egp(333.33), "50.1234"), egp(16_707.63));
  // multiplied as integers: as floats 170 × 47.55 = 8083.4999… and rounded down a piaster
  assert.equal(atRate(egp(1.7), "47.55"), egp(80.84));
});

test("client 29/11: a dollar contract's amount in a message is in dollars, with the screens' 0-9 digits", () => {
  const s = formatUSD(275_050);
  assert.match(s, /2,750\.50/);
  assert.match(s, /US\$/);
  assert.doesNotMatch(s, /ج\.م|[٠-٩]/);
});

test("M-11 3.2: next year's rent with a 10% yearly increase", () => {
  assert.equal(nextYearValue(egp(120_000), 10), egp(132_000));
  assert.equal(nextYearValue(egp(120_000), 0), egp(120_000));
});

test("M-11 3.3: «قرّب يخلص» at 90 days or less, active contracts only", () => {
  assert.equal(endingSoon("Active", "2027-02-03", "2026-11-05"), true); // 90 days
  assert.equal(endingSoon("Active", "2027-02-04", "2026-11-05"), false); // 91
  assert.equal(endingSoon("Active", "2026-11-04", "2026-11-05"), false); // already over
  assert.equal(endingSoon("Terminated", "2026-12-01", "2026-11-05"), false);
});

test("installment states: paid, partial (Partially Paid), late, not due yet", () => {
  const i = { dueOn: "2026-11-01", amount: egp(10_000) };
  assert.equal(installmentState({ ...i, paid: egp(10_000) }, "2026-11-05"), "paid");
  assert.equal(installmentState({ ...i, paid: egp(4_000) }, "2026-11-05"), "partial");
  assert.equal(installmentState({ ...i, paid: 0 }, "2026-11-05"), "late");
  assert.equal(installmentState({ ...i, paid: 0 }, "2026-10-30"), "due");
});

test("M-11 6.1 Aging: what is owed on late installments, by 0–30 / 31–60 / 61–90 / +90 days late", () => {
  const today = "2026-11-05";
  const lines = [
    { dueOn: "2026-10-20", amount: egp(10_000), paid: egp(4_000) }, // 16 days, 6,000 left
    { dueOn: "2026-09-01", amount: egp(10_000), paid: 0 }, // 65 days
    { dueOn: "2026-06-01", amount: egp(10_000), paid: egp(10_000) }, // paid: nothing owed
    { dueOn: "2026-05-01", amount: egp(5_000), paid: 0 }, // 188 days
    { dueOn: "2026-11-05", amount: egp(10_000), paid: 0 }, // due today: not late yet
  ];
  assert.deepEqual(agingBuckets(lines, today), [egp(6_000), 0, egp(10_000), egp(5_000)]);
});

test("M-11 2.3: early termination needs a reason; the penalty can be 0, never negative; an active contract only", () => {
  assert.equal(terminationProblem("Active", "العميل نقل", egp(20_000)), null);
  assert.equal(terminationProblem("Active", "العميل نقل", 0), null);
  assert.equal(terminationProblem("Active", "  ", 0), "اكتب سبب الفسخ");
  assert.equal(terminationProblem("Active", "x", -1), "الغرامة مايبقاش بالسالب");
  assert.equal(terminationProblem("Ended", "x", 0), "العقد ده مش شغال");
});

test("6.4: an active contract past its last day has ended", () => {
  assert.equal(expired("Active", "2026-11-04", "2026-11-05"), true);
  assert.equal(expired("Active", "2026-11-05", "2026-11-05"), false); // its last day
  assert.equal(expired("Terminated", "2026-11-01", "2026-11-05"), false);
});

test("M-11 2.2 · 3.2: a new value is spread over what isn't paid yet; paid installments stay", () => {
  // 120,000 in 4 × 30,000; the first paid, the second half paid; the value goes up to 132,000
  const lines = [{ amount: egp(30_000), paid: egp(30_000) }, { amount: egp(30_000), paid: egp(15_000) }, { amount: egp(30_000), paid: 0 }, { amount: egp(30_000), paid: 0 }];
  const r = respread(lines, egp(132_000));
  assert.deepEqual(r, { amounts: [egp(30_000), egp(15_000) + egp(29_000), egp(29_000), egp(29_000)] }); // 87,000 left ÷ 3
  assert.deepEqual(respread(lines, egp(40_000)), { problem: "القيمة الجديدة أقل من اللي اتدفع بالفعل" });
  assert.deepEqual(respread([{ amount: egp(10), paid: egp(10) }], egp(20)), { problem: "مفيش أقساط لسه ماتدفعتش تشيل الفرق" });
});

test("a sale signed on the 29th keeps the 29th after February (each due day counts from the signing day)", () => {
  const plan = salePlan({ signedOn: "2026-11-29", price: egp(300_000), cash: false, downPayment: egp(60_000), count: 8, everyMonths: 3 });
  assert.deepEqual(plan.map((l) => l.dueOn), ["2026-11-29", "2027-02-28", "2027-05-29", "2027-08-29", "2027-11-29", "2028-02-29", "2028-05-29", "2028-08-29", "2028-11-29"]);
});
