import { test } from "node:test";
import assert from "node:assert/strict";
import { egp, formatEGP } from "../src/money.ts";
import { type DealMoney, NO_DEDUCTIONS, allocateBy, asksRest, awaitsCollection, collectionEditProblem, collectionLines, collectionProblem, collectionSplit, deductionsProblem, payoutDue, payoutProblem, payoutState, tcrPaid, collectionStatus, remaining, restProblem, splitDeal, targetAchieved, effectiveTlPct, tlCuts, tlParts, tlYearEnd, transactionsOf } from "../src/commission.ts";
import { teamResult, tlAdjustment } from "../src/team-leader.ts";
import { cancelProblem, changes, closedTooSoon, collectionDateProblem, dealCode, dealSides, sellerSideOf, execState, executeProblem, commissionsValid, papersProblem, reviewProblem, sellerApprovalProblem, signProblem, takesNote, tcrCode } from "../src/deals.ts";

test("5.12: the TCR code comes from one sequence (T180…), and each salesperson on it signs once", () => {
  assert.equal(tcrCode(181n), "T181");
  const sigs = [{ employeeId: "ahmed", signedAt: null }, { employeeId: "mohamed", signedAt: new Date("2026-11-05T10:00:00Z") }];
  assert.equal(signProblem(sigs, "ahmed", "Partially Collected"), null);
  assert.equal(signProblem(sigs, "mohamed", "Fully Collected"), "مضيت عليها قبل كده");
  assert.equal(signProblem(sigs, "ziad", "Partially Collected"), "الـ TCR دي مش عليك");
  assert.equal(signProblem(sigs, null, "Partially Collected"), "الـ TCR دي مش عليك");
  assert.equal(signProblem(sigs, "ahmed", "Cancelled"), "الصفقة دي اتلغت · الـ TCR بتاعتها مبقتش بتتمضي");
});

test("5.4: Manar approves a waiting Seller on a live deal only", () => {
  assert.equal(sellerApprovalProblem("Pending Review", 1), null);
  assert.equal(sellerApprovalProblem("Fully Collected", 1), null);
  assert.match(sellerApprovalProblem("Rejected", 1)!, /اترفضت أو اتلغت/);
  assert.match(sellerApprovalProblem("Cancelled", 1)!, /اترفضت أو اتلغت/);
  assert.equal(sellerApprovalProblem("Approved", 0), "مفيش Seller مستني موافقة على الصفقة دي");
});

test("5.3: a collection is dated between the deal's close day and today", () => {
  assert.equal(collectionDateProblem("2026-11-10", "2026-11-01", "2026-11-25"), null);
  assert.equal(collectionDateProblem("2026-11-01", "2026-11-01", "2026-11-25"), null);
  assert.equal(collectionDateProblem("2026-11-25", "2026-11-01", "2026-11-25"), null);
  assert.equal(collectionDateProblem("2026-11-26", "2026-11-01", "2026-11-25"), "تاريخ التحصيل مينفعش يبقى بعد النهارده");
  assert.equal(collectionDateProblem("2026-10-31", "2026-11-01", "2026-11-25"), "تاريخ التحصيل مينفعش يبقى قبل يوم قفل الصفقة");
});

const deal = (over: Partial<DealMoney> = {}): DealMoney => ({
  status: "Approved", commissionOwner: egp(50_000), commissionClient: egp(50_000),
  payments: [{ side: "owner", amount: egp(50_000) }, { side: "client", amount: egp(50_000) }],
  buyers: ["ahmed", "ziad"], sellers: ["mohamed"], sellerApproved: true, targetBase: null, offTarget: false, ...over,
});
const scheme = () => 30;

test("client example: 100,000 → 25,000 to each of two buyers, 50,000 to the seller, 30% scheme", () => {
  const s = splitDeal(deal(), scheme);
  assert.deepEqual(s.map((x) => [x.salesId, x.share, x.commission]), [
    ["ahmed", egp(25_000), egp(7_500)],
    ["ziad", egp(25_000), egp(7_500)],
    ["mohamed", egp(50_000), egp(15_000)],
  ]);
});

test("the Seller counts only after Manar approves them", () => {
  const s = splitDeal(deal({ sellerApproved: false }), scheme);
  assert.deepEqual(s.map((x) => x.salesId), ["ahmed", "ziad"]);
});

test("the note override changes the target only, never the commission", () => {
  const [ahmed] = splitDeal(deal({ targetBase: egp(60_000) }), scheme);
  assert.equal(ahmed!.targetShare, egp(15_000));
  assert.equal(ahmed!.commission, egp(7_500));
});

test("nothing counts before the first collection; partial and full collection statuses", () => {
  const none = deal({ payments: [] });
  assert.equal(transactionsOf("ahmed", [none]), 0);
  assert.equal(collectionStatus(none), "Approved");
  assert.equal(collectionStatus(deal({ payments: [{ side: "client", amount: egp(10_000) }] })), "Partially Collected");
  assert.equal(collectionStatus(deal()), "Fully Collected");
});

test("cancelled and off-target deals", () => {
  assert.equal(transactionsOf("ahmed", [deal({ status: "Cancelled" })]), 0);
  assert.equal(transactionsOf("ahmed", [deal({ offTarget: true })]), 1); // still a Done Deal…
  assert.equal(targetAchieved("ahmed", [deal({ offTarget: true })], scheme), 0); // …but not in the target
});

test("Team Leader: 4 × 1,000,000 targets = 4,000,000; the tier comes from the team's achievement", () => {
  const tiers = [{ below: 70, percent: 4 }, { below: Infinity, percent: 6 }];
  const m = (achieved: number) => ({ goal: egp(1_000_000), achieved: egp(achieved), shareOfCollections: egp(achieved) });
  const low = teamResult([m(500_000), m(500_000), m(500_000), m(500_000)], tiers);
  assert.equal(low.goal, egp(4_000_000));
  assert.equal(low.tier.percent, 4);
  assert.equal(low.commission, egp(80_000)); // 4% of 2,000,000
  assert.equal(teamResult([m(800_000), m(800_000), m(800_000), m(800_000)], tiers).tier.percent, 6);
});

test("5.8: the TL's balance follows the month's figure; only the difference is booked", () => {
  // 80,000 posted at 4%; the team reaches 70% → 6% of 2,800,000 = 168,000 → 88,000 more
  assert.deepEqual(tlAdjustment(egp(168_000), egp(80_000), "5305", "tl"), [{ accountId: "5305", debit: egp(88_000), credit: 0 }, { accountId: "tl", debit: 0, credit: egp(88_000) }]);
  assert.equal(tlAdjustment(egp(80_000), egp(80_000), "5305", "tl"), null);
  assert.deepEqual(tlAdjustment(egp(70_000), egp(80_000), "5305", "tl"), [{ accountId: "tl", debit: egp(10_000), credit: 0 }, { accountId: "5305", debit: 0, credit: egp(10_000) }]);
});

test("5.4: a Seller counts only once approved; their half then goes to them", () => {
  const scheme = () => 20;
  assert.deepEqual(splitDeal(deal({ sellerApproved: false }), scheme).map((s) => s.side), ["buyer", "buyer"]);
  const seller = splitDeal(deal(), scheme).find((s) => s.side === "seller")!;
  assert.equal(seller.share, egp(50_000));
  assert.equal(seller.commission, egp(10_000));
});

// ── registering and reviewing a Done Deal (M-02 2.1 · Q9) ──

test("«حد معاك في الديل Buyer؟»: the closer plus the others on the Buyer side; the unit's agent is the Seller", () => {
  assert.deepEqual(dealSides("ahmed", ["ziad"], "mohamed"), { buyers: ["ahmed", "ziad"], sellers: ["mohamed"] });
  assert.deepEqual(dealSides("ahmed", ["ahmed"], null), { buyers: ["ahmed"], sellers: [] }); // no agent, no Seller; no duplicate buyer
  assert.deepEqual(dealSides("ahmed", [], "ahmed"), { buyers: ["ahmed"], sellers: [] }); // the closer brought the unit himself
});

test("a deal expects some commission from the Owner or the Client", () => {
  assert.equal(commissionsValid(egp(50_000), 0), true);
  assert.equal(commissionsValid(0, 0), true); // Nancy 16/12: not required
  assert.equal(commissionsValid(egp(-1), egp(10)), false);
  assert.equal(dealCode(301n), "D-301");
});

test("Q9: the Office Manager reviews once; a rejection needs its reason", () => {
  assert.equal(reviewProblem("Pending Review", "approve", undefined), null);
  assert.equal(reviewProblem("Pending Review", "reject", "  "), "اكتبي سبب الرفض");
  assert.equal(reviewProblem("Pending Review", "reject", "المساحة غلط"), null);
  assert.equal(reviewProblem("Approved", "approve", undefined), "الصفقة دي اتراجعت قبل كده");
  assert.equal(reviewProblem("Rejected", "reject", "تاني"), "الصفقة دي اتراجعت قبل كده");
});

test("5.2: only the amounts and fields that changed are audited, old next to new", () => {
  const before = { space: 400, commissionOwner: "50000.00", commissionClient: "0.00", type: "Rent" };
  assert.deepEqual(changes(before, { space: 400, commissionOwner: "45000.00", type: undefined }), { before: { commissionOwner: "50000.00" }, after: { commissionOwner: "45000.00" } });
  assert.equal(changes(before, { space: 400 }), null);
});

test("Q13 · 5.6: created today and closed tomorrow (within 24 hours) → Alarm, out of the target", () => {
  const created = new Date("2026-11-04T15:00:00Z");
  assert.equal(closedTooSoon(created, new Date("2026-11-05T10:00:00Z"), 24), true); // the next day, 19 hours later
  assert.equal(closedTooSoon(created, new Date("2026-11-05T15:00:00Z"), 24), true); // exactly 24 hours
  assert.equal(closedTooSoon(created, new Date("2026-11-05T15:01:00Z"), 24), false);
  assert.equal(closedTooSoon(created, new Date("2026-11-05T10:00:00Z"), 12), false); // the admin set 12 hours in the lead rules
});

test("the note goes on a deal that is on the sheet only", () => {
  assert.equal(takesNote("Approved"), true);
  assert.equal(takesNote("Fully Collected"), true);
  assert.equal(takesNote("Pending Review"), false);
  assert.equal(takesNote("Cancelled"), false);
});

test("5.3 · client 2/12: a collection is on an approved deal, above zero, with no upper limit (less or more than expected)", () => {
  const none = deal({ payments: [] }), part = deal({ status: "Partially Collected", payments: [{ side: "client", amount: egp(30_000) }] });
  assert.equal(collectionProblem(none, egp(30_000)), null);
  assert.equal(collectionProblem(part, egp(70_001)), null); // more than the whole expected commission is fine
  assert.equal(collectionProblem(deal({ payments: [], commissionOwner: 0 }), egp(1)), null); // even from a side nobody expected
  assert.match(collectionProblem(none, 0)!, /أكبر من صفر/);
  assert.match(collectionProblem(deal({ status: "Fully Collected" }), egp(1))!, /اتوافق عليها/);
  assert.match(collectionProblem(deal({ status: "Pending Review", payments: [] }), egp(1))!, /اتوافق عليها/);
});

test("client 2/12 «فاضل فلوس من الصفقة؟»: asked while a side brought less than expected; لأ closes, أيوه needs the rest and its day", () => {
  const short = deal({ payments: [{ side: "client", amount: egp(30_000) }] });
  assert.equal(asksRest(short), true);
  assert.equal(asksRest(deal()), false); // both sides covered: Fully Collected without asking
  assert.equal(asksRest(deal({ payments: [{ side: "client", amount: egp(80_000) }, { side: "owner", amount: egp(50_000) }] })), false); // more is fine
  assert.equal(restProblem(short, undefined, "2026-12-02"), "جاوب: فاضل فلوس من الصفقة؟");
  assert.equal(restProblem(short, { more: false }, "2026-12-02"), null);
  assert.equal(restProblem(short, { more: true }, "2026-12-02"), "اكتب الباقي المتوقع كام");
  assert.equal(restProblem(short, { more: true, rest: egp(70_000) }, "2026-12-02"), "اختار تاريخ تحصيل الباقي");
  assert.equal(restProblem(short, { more: true, rest: egp(70_000), dueOn: "2026-12-01" }, "2026-12-02"), "تاريخ تحصيل الباقي مينفعش يبقى قبل تاريخ التحصيل");
  assert.equal(restProblem(short, { more: true, rest: egp(70_000), dueOn: "2026-12-20" }, "2026-12-02"), null);
  assert.equal(restProblem(deal(), undefined, "2026-12-02"), null); // not asked
  // لأ → Fully Collected though less came in; أيوه → Partially, and what's left is what Ahmed said, not the estimate
  assert.equal(collectionStatus(deal({ payments: [{ side: "client", amount: egp(30_000), closes: true }] })), "Fully Collected");
  assert.equal(remaining(deal({ payments: [{ side: "client", amount: egp(30_000), closes: true }] })), 0);
  const open = deal({ payments: [{ side: "client", amount: egp(30_000), rest: egp(40_000) }] });
  assert.equal(collectionStatus(open), "Partially Collected");
  assert.equal(remaining(open), egp(40_000));
  assert.equal(remaining(short), egp(70_000)); // recorded before 2/12: the estimate left
});

test("client 2/12: the NET — the client's own example, 1,000,000 collected", () => {
  const s = collectionSplit(egp(1_000_000), { ...NO_DEDUCTIONS, vat: egp(100_000), incomeTax: egp(50_000), external: egp(50_000), charityPct: 3, tlPct: 6 }, 0.5);
  assert.equal(s.net, egp(800_000)); // 1,000,000 − 200,000 of deductions
  assert.equal(s.taxes, egp(150_000)); // → «مكاسب ضرائب»
  assert.equal(s.officeManager, egp(4_000)); // Nancy 0.5% of the NET
  assert.equal(s.tl, egp(48_000)); // the TL 6%
  assert.equal(s.charity, egp(24_000)); // فلوس لله 3%
  // each salesperson's share is on the 800,000: two buyers and a seller → 200,000 · 200,000 · 400,000
  const shares = splitDeal(deal({ payments: [{ side: "client", amount: s.gross, net: s.net }] }), scheme);
  assert.deepEqual(shares.map((x) => [x.salesId, x.share, x.commission]), [["ahmed", egp(200_000), egp(60_000)], ["ziad", egp(200_000), egp(60_000)], ["mohamed", egp(400_000), egp(120_000)]]);
  // the invoice bought comes off the NET too; Nancy / TL / charity never do
  assert.equal(collectionSplit(egp(100_000), { ...NO_DEDUCTIONS, invoicePurchase: egp(10_000), tlPct: 10 }, 0.5).net, egp(90_000));
  assert.equal(deductionsProblem(egp(100_000), { ...NO_DEDUCTIONS, vat: egp(60_000), external: egp(40_001) }, [3]), "الخصومات أكبر من المبلغ المتحصّل");
  assert.equal(deductionsProblem(egp(100_000), { ...NO_DEDUCTIONS, charityPct: 4 }, [3, 3.5]), "اختار نسبة «فلوس لله» من القايمة");
  assert.equal(deductionsProblem(egp(100_000), { ...NO_DEDUCTIONS, charityPct: 3.5, tlPct: 8 }, [3, 3.5]), null);
});

test("client 2/12: the collection's entry — the client's example posts balanced, to the right lines", () => {
  const s = { ...collectionSplit(egp(1_000_000), { ...NO_DEDUCTIONS, vat: egp(100_000), incomeTax: egp(50_000), external: egp(50_000), charityPct: 3, tlPct: 6 }, 0.5), ops: 0 };
  const a = {
    client: "113001", revenue: "4101", taxGains: "4203", invoiceExpense: "5215", invoiceDue: "211inv", externalExpense: "5304", externalDue: "211ext",
    opsExpense: "5303", opsDue: "21104", officeManagerExpense: "5318", officeManagerDue: "21103nancy", tlExpense: "5305",
    tls: [{ accountId: "21103tl", amount: s.tl }], charity: "11105", cash: "11201",
  };
  const lines = collectionLines(s, a, false)!;
  const on = (id: string) => lines.filter((l) => l.accountId === id).reduce((t, l) => t + l.credit - l.debit, 0);
  assert.equal(on("4101"), egp(850_000)); // the commission revenue: what came in less the taxes
  assert.equal(on("4203"), egp(150_000)); // مكاسب ضرائب
  assert.equal(on("113001"), -egp(1_000_000)); // the receipt voucher credits it back
  assert.equal(on("5304"), -egp(50_000));
  assert.equal(on("211ext"), egp(50_000)); // عمولات خارجية owed
  assert.equal(on("21103nancy"), egp(4_000));
  assert.equal(on("21103tl"), egp(48_000));
  assert.equal(on("11105"), -egp(24_000)); // into «حساب لله» from the bank it came into
  assert.equal(on("11201"), egp(24_000));
  assert.equal(lines.reduce((t, l) => t + l.debit, 0), lines.reduce((t, l) => t + l.credit, 0));
  // a deal whose whole commission was booked at its first collection (before 2/12): only the taxes move to «مكاسب ضرائب»
  const old = collectionLines({ ...collectionSplit(egp(100_000), { ...NO_DEDUCTIONS, vat: egp(14_000) }, 0), ops: 0 }, { ...a, officeManagerDue: null, tls: [] }, true)!;
  assert.deepEqual(old, [{ accountId: "4101", debit: egp(14_000), credit: 0 }, { accountId: "4203", debit: 0, credit: egp(14_000) }]);
  assert.equal(collectionLines({ ...collectionSplit(egp(100_000), NO_DEDUCTIONS, 0), ops: 0 }, { ...a, officeManagerDue: null, tls: [] }, true), null);
});

test("client 2/12: the TL's % goes to each share's TL in proportion; one team → all to its TL", () => {
  assert.deepEqual(allocateBy(100, [1, 1, 1]), [34, 33, 33]);
  assert.deepEqual(allocateBy(egp(48_000), [0, 0]), [0, 0]);
  const shares = [{ salesId: "ahmed", share: egp(200_000) }, { salesId: "ziad", share: egp(200_000) }, { salesId: "mohamed", share: egp(400_000) }];
  assert.deepEqual([...tlParts(egp(48_000), shares, () => "tl1")], [["tl1", egp(48_000)]]);
  const two = tlParts(egp(48_000), shares, (id) => (id === "mohamed" ? "tl2" : "tl1"));
  assert.deepEqual([...two], [["tl1", egp(24_000)], ["tl2", egp(24_000)]]);
  assert.deepEqual([...tlParts(egp(48_000), shares, (id) => (id === "mohamed" ? null : "tl1"))], [["tl1", egp(48_000)]]);
});

test("M-02 · «حصّل عمولة» waits on the accountant from the approval until the deal is fully collected", () => {
  assert.equal(awaitsCollection(deal({ payments: [] })), true);
  assert.equal(awaitsCollection(deal({ status: "Partially Collected", payments: [{ side: "client", amount: egp(30_000) }] })), true);
  assert.equal(awaitsCollection(deal({ status: "Fully Collected" })), false);
  assert.equal(awaitsCollection(deal({ status: "Pending Review", payments: [] })), false);
  assert.equal(awaitsCollection(deal({ status: "Cancelled", payments: [] })), false);
  assert.equal(awaitsCollection(deal({ payments: [], commissionOwner: 0, commissionClient: 0 })), false);
});

test("12 · 9.6: only a deal on the sheet is cancelled, once, with a reason", () => {
  assert.equal(cancelProblem("Fully Collected", "العميل رجع في كلامه"), null);
  assert.equal(cancelProblem("Approved", "x"), null);
  assert.equal(cancelProblem("Cancelled", "x"), "الصفقة دي اتلغت قبل كده");
  assert.equal(cancelProblem("Pending Review", "x"), "الإلغاء بيبقى على صفقة اتوافق عليها");
  assert.equal(cancelProblem("Approved", "  "), "اكتب سبب الإلغاء");
});

test("5.15 · finance corrects a collection: a reason, above zero, no upper limit, a fully collected deal can't drop back", () => {
  const part = deal({ status: "Partially Collected", payments: [{ side: "client", amount: egp(30_000) }, { side: "owner", amount: egp(20_000) }] });
  const as = (amount: number) => ({ ...part, payments: [{ side: "client" as const, amount }, { side: "owner" as const, amount: egp(20_000) }] });
  assert.equal(collectionEditProblem(part, as(egp(35_000)), egp(30_000), egp(35_000), "المبلغ اتسجّل غلط"), null);
  assert.equal(collectionEditProblem(part, as(egp(90_000)), egp(30_000), egp(90_000), "x"), null);
  assert.equal(collectionEditProblem(part, as(egp(35_000)), egp(30_000), egp(35_000), "  "), "اكتب السبب");
  assert.equal(collectionEditProblem(part, as(0), egp(30_000), 0, "x"), "المبلغ لازم يبقى أكبر من صفر");
  assert.equal(collectionEditProblem(part, as(egp(30_000)), egp(30_000), egp(30_000), "x"), "ده نفس المبلغ");
  const full = deal({ status: "Fully Collected" });
  assert.match(collectionEditProblem(full, { ...full, payments: [{ side: "owner", amount: egp(40_000) }, { side: "client", amount: egp(50_000) }] }, egp(50_000), egp(40_000), "x")!, /اتحصّلت بالكامل/);
  // closed by «لأ»: a lower amount keeps it closed
  const closed = deal({ status: "Fully Collected", payments: [{ side: "client", amount: egp(30_000), closes: true }] });
  assert.equal(collectionEditProblem(closed, { ...closed, payments: [{ side: "client", amount: egp(20_000), closes: true }] }, egp(30_000), egp(20_000), "x"), null);
  assert.equal(collectionEditProblem(deal({ status: "Cancelled" }), deal(), egp(50_000), egp(40_000), "x"), "التعديل بيبقى على تحصيل صفقة شغالة");
});

test("9.15: commission is payable once fully collected, less what was paid; never above what's due or the 21103 balance", () => {
  const full = deal({ status: "Fully Collected" });
  assert.equal(payoutDue(full, "mohamed", scheme, 0), egp(15_000)); // the client's example: 30% of the Seller's 50,000
  assert.equal(payoutDue(full, "mohamed", scheme, egp(10_000)), egp(5_000));
  assert.equal(payoutDue(full, "mohamed", scheme, egp(15_000)), 0);
  assert.equal(payoutDue(deal({ status: "Partially Collected" }), "mohamed", scheme, 0), 0);
  assert.equal(payoutState(full, egp(5_000)), "مستحقة · اتحصّلت بالكامل");
  assert.equal(payoutState(full, 0), "اتصرفت");
  assert.equal(payoutState(deal({ payments: [] }), 0), "لسه مااتحصّلتش");
  assert.equal(payoutProblem(egp(5_000), egp(20_000), egp(5_000)), null);
  assert.equal(payoutProblem(egp(5_000), egp(20_000), egp(5_001)), `المستحق ${formatEGP(egp(5_000))} بس`);
  assert.equal(payoutProblem(0, egp(20_000), egp(1)), "مفيش عمولة مستحقة هنا");
  assert.equal(payoutProblem(egp(5_000), egp(2_000), egp(5_000)), `رصيد حسابه في العمولات المستحقة ${formatEGP(egp(2_000))} بس`);
  assert.equal(payoutProblem(egp(5_000), egp(20_000), 0), "المبلغ لازم يبقى أكبر من صفر");
});

test("M-02 3.1 · KPI 2202: the execution chip — on time, late, or past its date and not done", () => {
  assert.equal(execState(null, null, "2026-11-06"), null);
  assert.equal(execState("2026-11-10", null, "2026-11-06"), null); // still in time
  assert.equal(execState("2026-11-05", null, "2026-11-06"), "overdue"); // «متأخرة عن ميعاد التنفيذ»
  assert.equal(execState("2026-11-06", "2026-11-06", "2026-11-06"), "on-time"); // the due day itself is on time
  assert.equal(execState("2026-11-05", "2026-11-06", "2026-11-06"), "late"); // «اتنفذت متأخر»
  assert.equal(execState(null, "2026-11-06", "2026-11-06"), "on-time"); // no date set: the demo counts it on time
  assert.equal(executeProblem("Approved", false), null);
  assert.equal(executeProblem("Fully Collected", true), "اتسجّل التنفيذ قبل كده");
  assert.equal(executeProblem("Pending Review", false), "التنفيذ بيتسجّل على صفقة اتوافق عليها بس");
});

test("M-02 3.1: Finance marks the papers «سليمة», or «فيها خطأ» with what's wrong, on a deal on the sheet", () => {
  assert.equal(papersProblem("Approved", true, undefined), null);
  assert.equal(papersProblem("Partially Collected", false, "التفويض ناقص إمضاء"), null);
  assert.equal(papersProblem("Approved", false, "  "), "اكتب الخطأ إيه");
  assert.equal(papersProblem("Cancelled", true, undefined), "مراجعة الأوراق بتبقى على صفقة اتوافق عليها بس");
});

test("formatEGP: messages use the screens' 0-9 digits and keep the piasters", () => {
  const s = formatEGP(275_050);
  assert.match(s, /2,750\.50/);
  assert.doesNotMatch(s, /[٠-٩]/);
});

test("client 2/12 «الـ TCRs»: a TCR's commission is paid, not yet, or partly", () => {
  assert.equal(tcrPaid(egp(5_000), 0), "none");
  assert.equal(tcrPaid(egp(5_000), egp(2_000)), "partial");
  assert.equal(tcrPaid(egp(5_000), egp(5_000)), "paid");
  assert.equal(tcrPaid(0, 0), "none");
});

test("client 14/12: a unit outside the inventory sheet or with a «Company» agent → no Seller, the side says why", () => {
  assert.equal(sellerSideOf({ inSheet: false, agentIsCompany: false }), "outside");
  assert.equal(sellerSideOf({ inSheet: true, agentIsCompany: true }), "company");
  assert.equal(sellerSideOf({ inSheet: true, agentIsCompany: false }), null);
  assert.deepEqual(dealSides("ahmed", [], "randa", "company"), { buyers: ["ahmed"], sellers: [] });
});

test("client 14/12: Seller side «Company» / «Not in inventory sheet» → the Buyers split the whole commission", () => {
  const d: DealMoney = { status: "Fully Collected", commissionOwner: 0, commissionClient: 15_400_000, payments: [{ side: "client", amount: 15_400_000 }],
    buyers: ["ahmed"], sellers: [], sellerApproved: true, targetBase: null, offTarget: false, sellerSide: "company" };
  assert.deepEqual(splitDeal(d, () => 10).map((x) => [x.salesId, x.share, x.commission]), [["ahmed", 15_400_000, 1_540_000]]);
  assert.deepEqual(splitDeal({ ...d, buyers: ["ahmed", "ziad"], sellerSide: "outside" }, () => 10).map((x) => x.share), [7_700_000, 7_700_000]);
  // a normal deal with no Seller keeps half on the Buyer side
  assert.equal(splitDeal({ ...d, sellerSide: null }, () => 10)[0]!.share, 7_700_000);
});

test("client 14/12: each TL gets their own tier's % on their people's part of the NET; on 31/12 the year is settled at the final tier", () => {
  const tlOf = (sid: string) => ({ a: "tl1", b: "tl2", c: null } as Record<string, string | null>)[sid] ?? null;
  // NET 100,000 over two salespeople with a TL (equal shares): 50,000 each; tl1 at 4%, tl2 at 6%
  const cuts = tlCuts(100_000_00, [{ salesId: "a", share: 77_000_00 }, { salesId: "b", share: 77_000_00 }], tlOf, (id) => (id === "tl1" ? 4 : 6));
  assert.deepEqual(cuts.map((c) => [c.tlId, c.base, c.pct, c.amount]), [["tl1", 50_000_00, 4, 2_000_00], ["tl2", 50_000_00, 6, 3_000_00]]);
  assert.equal(effectiveTlPct(100_000_00, cuts), 5);
  assert.deepEqual(tlCuts(100_000_00, [{ salesId: "c", share: 1 }], tlOf, () => 4), []); // nobody with a TL
  // the year: 1,000,000 taken at 4% along the way (40,000); the team reached the 8% tier → 80,000 owed, 40,000 still due
  assert.deepEqual(tlYearEnd([{ base: 600_000_00, amount: 24_000_00 }, { base: 400_000_00, amount: 16_000_00 }], 8), { base: 1_000_000_00, paid: 40_000_00, owed: 80_000_00, due: 40_000_00 });
});
