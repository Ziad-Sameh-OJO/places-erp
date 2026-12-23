/**
 * 9.14 · payroll (M-07, the accountant's meeting 4 Nov) with 9.3's monthly advance deduction: the accountant picks how
 * much of an advance comes off this month; «اصرف المرتبات كلها» posts one voucher with one balanced entry
 * (5202 / 5301 → the person's 131xx + the bank); once a month; every employee hears their net.
 * 7.9: HR approves the month's deductions (attendance + approved penalties) once; payroll reads exactly those numbers.
 * The run and the approval are removed afterwards (one per month), and the two salaries are put back.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { monthLabel, nextMonth, payrollMonth } from "@places/domain";
import { call, session } from "./helpers.ts";
import { balance, cleanFinance, fresh, runPrefix } from "./finance-helpers.ts";

const START = new Date();
const P = runPrefix("payroll");
const TODAY = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
// review Q2: the month a run pays now (up to the 15th: the previous one), and a day inside it for the penalties
const month = payrollMonth(TODAY);
const penaltyDay = month === TODAY.slice(0, 7) ? TODAY : `${month}-28`;
let ahmed: string, sales: string, admin: string, basant: string, tl: string;
let bank: { id: string }, safe: { id: string };
let mokhtar: { id: string; userId: string; salary: unknown; payMethod: string | null }, mohsen: { id: string; userId: string; salary: unknown; payMethod: string | null };
const cents = (s: string) => Math.round(Number(s) * 100);

/** The month's run with its voucher and entry (one per month: a leftover would refuse «اصرف المرتبات كلها»). */
async function dropRun() {
  const run = await prisma.payrollRun.findUnique({ where: { month } });
  if (!run) return;
  const move = await prisma.treasuryMove.findUnique({ where: { id: run.moveId } });
  await prisma.auditLog.deleteMany({ where: { entityId: { in: [run.id, run.moveId, move?.entryId ?? ""] } } });
  await prisma.payrollRun.delete({ where: { id: run.id } });
  await prisma.treasuryMove.delete({ where: { id: run.moveId } });
  if (move) await prisma.journalEntry.deleteMany({ where: { id: move.entryId } });
}

before(async () => {
  const adminEmail = (await prisma.user.findFirstOrThrow({ where: { roles: { some: { role: { key: "admin" } } } }, select: { email: true } })).email;
  [ahmed, sales, admin, basant, tl] = await Promise.all(["ahmed.ashraf@places-egy.com", "mohamed.mohsen@places-egy.com", adminEmail, "hr.manager@places-egy.com", "abdallah.sleem@places-egy.com"].map((e) => session(e)));
  mokhtar = await prisma.employee.findFirstOrThrow({ where: { user: { email: "mokhtar.gamal@places-egy.com" } }, select: { id: true, userId: true, salary: true, payMethod: true } });
  mohsen = await prisma.employee.findFirstOrThrow({ where: { user: { email: "mohamed.mohsen@places-egy.com" } }, select: { id: true, userId: true, salary: true, payMethod: true } });
  // what an interrupted run (or a manual check) left: this month's run and approval, Mohsen's advance account
  await dropRun();
  await prisma.deductionApproval.deleteMany({ where: { month } });
  await prisma.advanceDeduction.deleteMany({ where: { userId: { in: [mokhtar.userId, mohsen.userId] }, month } });
  await prisma.payrollAdjustment.deleteMany({ where: { month } });
  await cleanFinance("E2E payroll ", new Date(0), [mohsen.userId]);
  await prisma.employee.update({ where: { id: mokhtar.id }, data: { salary: "12000" } });
  await prisma.employee.update({ where: { id: mohsen.id }, data: { salary: "8000" } });
  bank = await fresh(ahmed, P, "112", "بنك المرتبات", "500000");
  safe = await fresh(ahmed, P, "111", "خزينة", "10000");
});
after(async () => {
  await dropRun();
  const ok = await prisma.deductionApproval.findUnique({ where: { month } });
  if (ok) { await prisma.auditLog.deleteMany({ where: { entityId: ok.id } }); await prisma.deductionApproval.delete({ where: { id: ok.id } }); }
  const pens = await prisma.penalty.findMany({ where: { text: { startsWith: P } }, select: { id: true } });
  await prisma.auditLog.deleteMany({ where: { entityId: { in: pens.map((x) => x.id) } } });
  await prisma.penalty.deleteMany({ where: { text: { startsWith: P } } });
  await prisma.notification.deleteMany({ where: { text: { startsWith: "الـ HR اعتمدت خصومات" }, createdAt: { gte: START } } });
  await prisma.advanceDeduction.deleteMany({ where: { userId: { in: [mokhtar.userId, mohsen.userId] }, month } });
  await prisma.auditLog.deleteMany({ where: { entity: "AdvanceDeduction", at: { gte: START } } });
  await prisma.notification.deleteMany({ where: { text: { startsWith: "اتصرف مرتب" }, createdAt: { gte: START } } });
  await prisma.payrollAdjustment.deleteMany({ where: { month } });
  await prisma.auditLog.deleteMany({ where: { OR: [{ entity: "PayrollAdjustment" }, { entity: "Employee", entityId: { in: [mokhtar.id, mohsen.id] } }], at: { gte: START } } });
  await prisma.employee.update({ where: { id: mokhtar.id }, data: { salary: mokhtar.salary as never, payMethod: mokhtar.payMethod } });
  await prisma.employee.update({ where: { id: mohsen.id }, data: { salary: mohsen.salary as never, payMethod: mohsen.payMethod } });
  await cleanFinance(P, START, [mohsen.userId]);
  await prisma.$disconnect();
});

test("only finance: sales 403 on payroll; the admin views but can't pay", async () => {
  assert.equal((await call("/finance/payroll", { cookie: sales })).status, 403);
  assert.equal((await call("/finance/payroll", { cookie: admin })).status, 200);
  assert.equal((await call("/finance/payroll/run", { method: "POST", cookie: admin, body: { fromId: bank.id } })).status, 403);
});

test("the advance deduction: default = all that's left, the accountant picks 1,000, never more than what's left (9.3)", async () => {
  const adv = await call("/finance/moves", { method: "POST", cookie: ahmed, body: { kind: "advance", fromId: safe.id, partyId: mohsen.userId, amount: "3000", memo: `${P} سلفة` } });
  assert.equal(adv.status, 201, JSON.stringify(adv.body));
  let row = (await call("/finance/payroll", { cookie: ahmed })).body.rows.find((r: { userId: string }) => r.userId === mohsen.userId);
  assert.equal(row.advance, "3000.00");
  assert.equal((await call(`/finance/payroll/advances/${mohsen.userId}`, { method: "PUT", cookie: ahmed, body: { amount: "5000" } })).status, 400);
  assert.equal((await call(`/finance/payroll/advances/${mohsen.userId}`, { method: "PUT", cookie: ahmed, body: { amount: "1000" } })).status, 200);
  row = (await call("/finance/payroll", { cookie: ahmed })).body.rows.find((r: { userId: string }) => r.userId === mohsen.userId);
  assert.equal(row.advance, "1000.00");
  assert.equal(row.net, "7000.00");
  assert.equal(row.line, "sales");
});

test("7.9: HR approves the month's deductions once; payroll reads exactly those; a TL, the admin and sales can't approve", async () => {
  const before = (await call("/finance/payroll", { cookie: ahmed })).body;
  assert.equal(before.deductionsApproved, false);
  assert.equal(before.month, month);
  // review Q2: no run before HR approves the month's deductions (the money waits rather than going out without them)
  const early = await call("/finance/payroll/run", { method: "POST", cookie: ahmed, body: { fromId: bank.id } });
  assert.equal(early.status, 400);
  assert.equal(early.body.error, `الـ HR لسه ماعتمدش خصومات شهر ${monthLabel(month)}`);
  assert.ok(before.rows.every((r: { attendance: string }) => r.attendance === "0.00")); // nothing until HR approves
  // an approved one-day penalty on Mokhtar (12,000 → 461.54 a day) joins his line
  assert.equal((await call("/hr/penalties", { method: "POST", cookie: basant, body: { employeeId: mokhtar.id, day: penaltyDay, type: "سلوك", text: `${P} جزاء`, deductionDays: 1 } })).status, 201);
  const live = (await call("/hr/deductions", { cookie: basant })).body;
  assert.equal(live.month, month); // HR's screen shows the month payroll pays
  const line = live.rows.find((r: { employeeId: string }) => r.employeeId === mokhtar.id);
  assert.ok(line.penaltyDays >= 1);
  // (+ a closed KPI quarter's amount, 11.6: the KPI test may close one meanwhile)
  assert.equal(Math.round(Number(line.amount) * 100), Math.min(12_000_00, Math.min(12_000_00, Math.round((12_000_00 / 26) * (line.attendanceDays + line.penaltyDays))) - Math.round(Number(line.kpi) * 100)));
  assert.equal(live.approved, null);
  // client 2/12: «الخصومات» + «التأخيرات» (− the KPI reward) are exactly the old single amount
  assert.equal(cents(line.deductions) + cents(line.late) - cents(line.kpi), cents(line.amount));

  for (const cookie of [tl, admin, sales]) assert.equal((await call("/hr/deductions/approve", { method: "POST", cookie })).status, 403);
  const r = await call("/hr/deductions/approve", { method: "POST", cookie: basant });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.ok(r.body.approved.by);
  assert.equal((await call("/hr/deductions/approve", { method: "POST", cookie: basant })).body.error, "خصومات الشهر ده اتعتمدت قبل كده");

  // frozen: a penalty after the approval doesn't change what was approved
  const nextBefore = (await call(`/hr/deductions?month=${nextMonth(month)}`, { cookie: basant })).body.rows.find((x: { employeeId: string }) => x.employeeId === mokhtar.id).penaltyDays;
  await call("/hr/penalties", { method: "POST", cookie: basant, body: { employeeId: mokhtar.id, day: penaltyDay, type: "سلوك", text: `${P} بعد الاعتماد`, deductionDays: 1 } });
  const approved = (await call("/hr/deductions", { cookie: basant })).body.rows.find((x: { employeeId: string }) => x.employeeId === mokhtar.id);
  assert.equal(approved.penaltyDays, line.penaltyDays);
  // review L7: … and it isn't lost: it lands in the next month's deductions
  const nextAfter = (await call(`/hr/deductions?month=${nextMonth(month)}`, { cookie: basant })).body.rows.find((x: { employeeId: string }) => x.employeeId === mokhtar.id).penaltyDays;
  assert.equal(nextAfter, nextBefore + 1);
  const pay = (await call("/finance/payroll", { cookie: ahmed })).body;
  assert.equal(pay.deductionsApproved, true);
  const row = pay.rows.find((x: { userId: string }) => x.userId === mokhtar.userId);
  assert.equal(row.attendance, approved.amount);
  assert.equal(row.deductions, approved.deductions);
  assert.equal(row.late, approved.late);
  assert.equal(cents(row.deductions) + cents(row.late) - cents(row.kpi), cents(row.attendance));
  assert.equal(Math.round(Number(row.net) * 100), 12_000_00 - Math.round(Number(approved.amount) * 100) - Math.round(Number(row.advance) * 100));
  const ok = await prisma.deductionApproval.findUniqueOrThrow({ where: { month } });
  assert.ok(await prisma.auditLog.findFirst({ where: { entity: "DeductionApproval", entityId: ok.id, action: "approve" } }));
});

test("client 2/12: HR sets «طريقة الدفع» in the file (audited; sales can't); payroll shows it last and totals the net per method", async () => {
  assert.equal((await call(`/hr/employees/${mohsen.id}`, { method: "PATCH", cookie: sales, body: { salary: "8000", payMethod: "InstaPay" } })).status, 403);
  assert.equal((await call(`/hr/employees/${mohsen.id}`, { method: "PATCH", cookie: basant, body: { salary: "8000", payMethod: "Bitcoin" } })).status, 400);
  const r = await call(`/hr/employees/${mohsen.id}`, { method: "PATCH", cookie: basant, body: { salary: "8000", payMethod: "InstaPay" } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.payMethod, "InstaPay");
  const log = await prisma.auditLog.findFirst({ where: { entity: "Employee", entityId: mohsen.id, at: { gte: START } }, orderBy: { at: "desc" } });
  assert.deepEqual(log?.after, { payMethod: "InstaPay" });
  await call(`/hr/employees/${mokhtar.id}`, { method: "PATCH", cookie: basant, body: { salary: "12000", payMethod: "كاش" } });
  const pay = (await call("/finance/payroll", { cookie: ahmed })).body;
  assert.equal(pay.rows.find((x: { userId: string }) => x.userId === mohsen.userId).payMethod, "InstaPay");
  const insta = pay.byMethod.find((m: { method: string }) => m.method === "InstaPay");
  assert.equal(insta.net, (() => { const n = pay.rows.filter((x: { payMethod: string | null }) => x.payMethod === "InstaPay").reduce((s: number, x: { net: string }) => s + cents(x.net), 0); return (n / 100).toFixed(2); })());
  assert.equal(pay.byMethod.reduce((s: number, m: { net: string }) => s + cents(m.net), 0), cents(pay.totals.net));
  assert.equal(pay.byMethod[0].method, "كاش"); // the list's order
});

test("client 2/12: the accountant edits a figure before paying (reason, audited, marked); HR and sales can't", async () => {
  const url = `/finance/payroll/adjust/${mokhtar.userId}/deductions`;
  const before = (await call("/finance/payroll", { cookie: ahmed })).body.rows.find((x: { userId: string }) => x.userId === mokhtar.userId);
  for (const cookie of [basant, sales]) assert.equal((await call(url, { method: "PUT", cookie, body: { value: "100", reason: "مراجعة" } })).status, 403);
  assert.equal((await call(url, { method: "PUT", cookie: ahmed, body: { value: "100" } })).status, 400); // a reason always
  assert.equal((await call(url, { method: "PUT", cookie: ahmed, body: { value: "-5", reason: "مراجعة" } })).status, 400);
  const r = await call(url, { method: "PUT", cookie: ahmed, body: { value: "100", reason: "الجزا اتلغى بعد المراجعة" } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((await call(`/finance/payroll/adjust/${mokhtar.userId}/manual`, { method: "PUT", cookie: ahmed, body: { value: "250", reason: "بدل مواصلات" } })).status, 200);
  const row = (await call("/finance/payroll", { cookie: ahmed })).body.rows.find((x: { userId: string }) => x.userId === mokhtar.userId);
  assert.equal(row.deductions, "100.00");
  assert.equal(row.manual, "250.00");
  assert.equal(row.edits.deductions.original, before.deductions);
  assert.equal(row.edits.deductions.reason, "الجزا اتلغى بعد المراجعة");
  assert.ok(row.edits.deductions.by);
  // net = salary − deductions − late + kpi + manual − insurance − advance
  assert.equal(cents(row.net), 12_000_00 - 100_00 - cents(row.late ?? "0") + cents(row.kpi) + 250_00 - cents(row.insurance) - cents(row.advance));
  assert.ok(await prisma.auditLog.findFirst({ where: { entity: "PayrollAdjustment", entityId: `${mokhtar.userId}:${month}:deductions`, at: { gte: START } } }));
});

test("«اصرف المرتبات كلها»: one voucher, one balanced entry; once a month; everyone notified (9.14)", async () => {
  const view = (await call("/finance/payroll", { cookie: ahmed })).body;
  const bank0 = await balance(ahmed, bank.id);
  // pressed twice at once (two tabs / two people): one run; the other waits and gets the refusal, not a 500
  const both = await Promise.all([1, 2].map(() => call("/finance/payroll/run", { method: "POST", cookie: ahmed, body: { fromId: bank.id } })));
  const r = both.find((x) => x.status === 201)!, lost = both.find((x) => x !== r)!;
  assert.ok(r, JSON.stringify(both.map((x) => x.body)));
  assert.equal(lost.status, 400, JSON.stringify(lost.body));
  assert.equal(lost.body.error, "مرتبات الشهر ده اتصرفت قبل كده");
  // the run's own net, not the view's: the KPI file gives Youssef a salary for a moment, and may do it in between
  const run = await prisma.payrollRun.findUniqueOrThrow({ where: { month } });
  assert.equal(await balance(ahmed, bank.id), bank0 - Math.round(Number(run.net) * 100));
  const entry = (await call(`/finance/journal/${r.body.entry.id}`, { cookie: ahmed })).body;
  assert.equal(entry.debit, entry.credit);
  assert.equal(entry.nature, "صرف مرتبات");
  // the expense is what was earned: salary − the deductions HR approved (7.9)
  const earned = (id: string) => { const x = view.rows.find((r: { userId: string }) => r.userId === id); return Number(x.salary) - Number(x.attendance); };
  assert.ok(Number(entry.lines.find((l: { code: string }) => l.code === "5301").debit) >= earned(mohsen.userId));
  assert.ok(Number(entry.lines.find((l: { code: string }) => l.code === "5202").debit) >= earned(mokhtar.userId));
  const advAccount = view.rows.find((x: { userId: string }) => x.userId === mohsen.userId).advanceAccountId;
  assert.equal(entry.lines.find((l: { accountId: string }) => l.accountId === advAccount).credit, "1000.00");
  // the accountant's edits are what was paid
  const paid = await prisma.payrollLine.findFirstOrThrow({ where: { runId: run.id, userId: mokhtar.userId } });
  assert.equal(paid.net.toFixed(2), view.rows.find((x: { userId: string }) => x.userId === mokhtar.userId).net);
  // locked once paid
  assert.equal((await call(`/finance/payroll/adjust/${mokhtar.userId}/deductions`, { method: "PUT", cookie: ahmed, body: { value: "0", reason: "بعد الصرف" } })).status, 409);
  assert.equal(await balance(ahmed, advAccount), 2_000_00);
  const again = await call("/finance/payroll/run", { method: "POST", cookie: ahmed, body: { fromId: bank.id } });
  assert.equal(again.status, 400);
  assert.equal(again.body.error, "مرتبات الشهر ده اتصرفت قبل كده");
  const after = (await call("/finance/payroll", { cookie: ahmed })).body;
  assert.equal(after.run.move.no, r.body.move.no);
  // #690: the paid month stays what was paid — a raise, another pay method or someone leaving doesn't change it
  const of = (v: { rows: { userId: string }[] }, id: string) => v.rows.find((x) => x.userId === id) as Record<string, unknown> | undefined;
  const { advanceLeft: owed, ...paidRow } = of(after, mokhtar.userId)!, { advanceLeft: owedBefore, ...viewRow } = of(view, mokhtar.userId)!;
  assert.equal(owed, owedBefore);
  assert.deepEqual(paidRow, viewRow); // the split, the edits and the pay method too
  assert.equal(after.totals.net, run.net.toFixed(2));
  await prisma.employee.update({ where: { id: mokhtar.id }, data: { salary: "20000", payMethod: "InstaPay" } });
  await prisma.employee.update({ where: { id: mohsen.id }, data: { salary: "0" } }); // out of the live sheet, as when he leaves
  const later = (await call("/finance/payroll", { cookie: ahmed })).body;
  assert.deepEqual(of(later, mokhtar.userId), of(after, mokhtar.userId));
  assert.equal(of(later, mohsen.userId)!.net, of(after, mohsen.userId)!.net);
  assert.equal(of(later, mohsen.userId)!.advance, "1000.00");
  assert.equal(later.totals.net, after.totals.net);
  assert.deepEqual(later.byMethod, after.byMethod);
  assert.ok(await prisma.notification.findFirst({ where: { userId: mohsen.userId, text: { contains: "باقي عليك" }, createdAt: { gte: START } } }));
  assert.ok(await prisma.auditLog.findFirst({ where: { entity: "PayrollRun", entityId: r.body.id } }));
});
