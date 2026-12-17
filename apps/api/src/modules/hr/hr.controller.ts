import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Query, Res, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";
import type { PrismaClient } from "@places/db";
import { ExcuseAsk, NewOneOnOne, NewPenalty, OneQuestions, LeaveAsk, LeaveReject, MonthQuery, BalancesQuery, AttendanceDayQuery, AttendanceEntry, DecideDay, HrSettings, AttendanceExport, AttendanceRange, EmployeeFilters, EmployeePatch, FINGERPRINT_COLUMNS, FingerprintRow, LinkUnmatched } from "@places/contracts";
import { sendXlsx } from "../../core/http/excel";
import { IMPORT_MAX_BYTES, IMPORT_TX, parseSheet, preview, type UploadedSheet } from "../../core/http/import";
import { AttendanceService } from "./attendance.service";
import { LeavesService } from "./leaves.service";
import { PeopleCareService } from "./people-care.service";
import { ExcusesService } from "./excuses.service";
import { PRISMA } from "../../core/database/database.module";
import { ZodPipe } from "../../core/http/zod.pipe";
import { Part, Requires, SignedIn } from "../../core/authz/requires.decorator";
import { partClosed } from "../../core/authz/parts";
import { Me, type CurrentUser } from "../../core/auth/current-user.decorator";
import { HrService } from "./hr.service";
import type { Tx } from "./hr.repository";

const sheet = FileInterceptor("file", { limits: { fileSize: IMPORT_MAX_BYTES, files: 1 } });
const byPersonDay = (r: FingerprintRow) => `${r.name.trim()}|${r.day}`;

/**
 * HTTP only: validate input, check the permission, call the service. M-05 · the employee file (7.1) and attendance (7.2 · 7.10 · 7.12).
 * Client 16/12 (Nancy): every tab and button of the HR page is a part of its own (@Part); salaries, penalties and the
 * employee files are refused here when their part is closed, not only hidden. The personal and Team Leader endpoints
 * (my leaves / excuses, the office lists, approve / reject by `canDecide`) and /ideal-kpi (the KPIs page) stay as they are.
 */
@Controller("hr")
export class HrController {
  constructor(private readonly hr: HrService, private readonly attendance: AttendanceService, private readonly leaves: LeavesService, private readonly care: PeopleCareService, private readonly excuses: ExcusesService, @Inject(PRISMA) private readonly db: PrismaClient) {}

  private readonly run = <T>(fn: (tx: Tx) => Promise<T>) => this.db.$transaction(fn);
  /** A fingerprint sheet (up to thousands of rows, a few queries each) or a name's waiting days: longer than Prisma's 5 s default. */
  private readonly importRun = <T>(fn: (tx: Tx) => Promise<T>) => this.db.$transaction(fn, IMPORT_TX);

  @Get("employees")
  @Requires("hr", "view")
  @Part("hr", "tabEmployees", "tabToday", "tabHistory", "tabPenalties", "tabWarnings") // the employees tab, and the name pickers of the other tabs (the service leaves the money out without «الموظفين»)
  list(@Me() me: CurrentUser, @Query(new ZodPipe(EmployeeFilters)) f: EmployeeFilters) {
    return this.hr.list(me, f);
  }

  @Get("employees/:id")
  @Requires("hr", "view")
  @Part("hr", "tabEmployees")
  file(@Me() me: CurrentUser, @Param("id") id: string) {
    return this.hr.file(me, id);
  }

  /**
   * HR (hr: edit), and — client 14/12 (Ahmed Ashraf) — the accountant (finance: edit): the salary, target, commission %,
   * joining date… of every employee. Only this file; attendance and the deduction settings stay HR's. The Super Admin
   * views but doesn't edit HR data (Q49).
   */
  @Patch("employees/:id")
  @Requires(["hr", "finance"], "edit")
  update(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(EmployeePatch)) body: EmployeePatch) {
    // client 16/12 (Nancy): HR's «تعديل بيانات الموظف وملفه», or finance's «تعديل … المرتبات» for the accountant — each
    // rides on the «edit» that opens this endpoint, so nobody loses it today
    if (!me.parts.open("hr", "btnEmployeeData") && !me.parts.open("finance", "btnEdit")) throw partClosed();
    return this.hr.update(me, id, body, this.run);
  }

  @Get("attendance/day")
  @Requires("hr", "view")
  @Part("hr", "tabToday")
  attendanceDay(@Me() me: CurrentUser, @Query(new ZodPipe(AttendanceDayQuery)) q: { day?: string }) {
    return this.attendance.day(me, q.day);
  }

  /** «تصدير الحضور» (demo hr.js · M-12 0.11): the day on the screen, with the demo's columns. */
  @Get("attendance/export")
  @Requires("hr", "export")
  @Part("hr", "btnExport")
  async exportAttendance(@Me() me: CurrentUser, @Query(new ZodPipe(AttendanceExport)) f: AttendanceExport, @Res() res: Response) {
    const { day, rows } = await this.attendance.exportDay(me, f);
    const DEDUCTION: Record<number, string> = { 1: "يوم", 0.5: "نص يوم", 0.25: "ربع يوم" };
    await sendXlsx(res, `الحضور ${day}.xlsx`, [
      { header: "اليوم", value: (a) => a.day },
      { header: "الموظف", value: (a) => a.name, width: 24 },
      { header: "القسم", value: (a) => a.department, width: 16 },
      { header: "Check-in", value: (a) => a.checkIn },
      { header: "Check-out", value: (a) => a.checkOut },
      { header: "Visit", value: (a) => a.visitAt },
      { header: "الحالة", value: (a) => a.label, width: 26 },
      { header: "دقايق", value: (a) => a.lateMinutes },
      { header: "الخصم", value: (a) => (a.deduction ? DEDUCTION[a.deduction] ?? a.deduction : a.confirmForgot ? "يوم · مستني Confirmation" : "") },
      // M-09 field permissions: a hidden amount isn't a column of zeros, it isn't there
      ...(me.fields.hidden("hr").has("deductionAmount") ? [] : [{ header: "مبلغ الخصم", value: (a: (typeof rows)[number]) => Number(a.deductionAmount) }]),
    ], rows, "الحضور");
  }

  @Get("attendance/history")
  @Requires("hr", "view")
  @Part("hr", "tabHistory")
  history(@Me() me: CurrentUser, @Query(new ZodPipe(AttendanceRange)) f: AttendanceRange) {
    return this.attendance.history(me, f);
  }

  @Get("attendance/weekly-delay")
  @Requires("hr", "view")
  @Part("hr", "tabHistory")
  weeklyDelay(@Me() me: CurrentUser, @Query(new ZodPipe(AttendanceRange)) f: AttendanceRange) {
    return this.attendance.weeklyDelay(me, f);
  }

  @Put("attendance")
  @Requires("hr", "edit")
  @Part("hr", "btnAttendance")
  entry(@Me() me: CurrentUser, @Body(new ZodPipe(AttendanceEntry)) body: AttendanceEntry) {
    return this.attendance.entry(me, body, this.run);
  }

  /** HR, 15 Nov: «حضور» / «غياب» / «Off» for someone who didn't punch (HR only: scope all, checked in the service). */
  @Post("attendance/decide")
  @HttpCode(200)
  @Requires("hr", "edit")
  @Part("hr", "btnAttendance")
  decide(@Me() me: CurrentUser, @Body(new ZodPipe(DecideDay)) body: DecideDay) {
    return this.attendance.decide(me, body, this.run);
  }

  /* ---- HR, 15 Nov · «شرايح وأنواع الخصم»: whoever sees HR reads them, HR edits ---- */
  @Get("settings")
  @Requires("hr", "view")
  settings() {
    return this.care.settings();
  }

  @Put("settings")
  @Requires("hr", "edit")
  @Part("hr", "btnCareerEdit") // the deduction tiers and penalty types sit on «التوفير»
  saveSettings(@Me() me: CurrentUser, @Body(new ZodPipe(HrSettings)) body: HrSettings) {
    return this.care.saveSettings(me, body, this.run);
  }

  /** «Confirm خصم يوم» on «نسي البصمة» (7.3). */
  @Post("attendance/:id/confirm-forgot")
  @HttpCode(200)
  @Requires("hr", "approve")
  @Part("hr", "btnPenalty") // «البصمة المنسية»
  confirmForgot(@Me() me: CurrentUser, @Param("id") id: string) {
    return this.attendance.confirmForgot(me, id, this.run);
  }

  @Post("attendance/unmatched/:id/link")
  @Requires("hr", "edit")
  @Part("hr", "btnAttendance") // «ربط الأسماء»
  link(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(LinkUnmatched)) body: { employeeId: string }) {
    return this.attendance.link(me, id, body.employeeId, this.importRun);
  }

  @Get("attendance/import/template")
  @Requires("hr", "import")
  @Part("hr", "btnAttendanceUpload")
  template(@Res() res: Response) {
    return sendXlsx(res, "قالب شيت البصمة.xlsx", Object.values(FINGERPRINT_COLUMNS).map((header) => ({ header, value: () => "", width: 20 })), []);
  }

  @Post("attendance/import/preview")
  @Requires("hr", "import") @UseInterceptors(sheet) @HttpCode(200)
  @Part("hr", "btnAttendanceUpload")
  async previewSheet(@UploadedFile() file?: UploadedSheet) {
    return preview(await parseSheet(file, FINGERPRINT_COLUMNS, FingerprintRow, byPersonDay));
  }

  @Post("attendance/import")
  @Requires("hr", "import") @UseInterceptors(sheet) @HttpCode(200)
  @Part("hr", "btnAttendanceUpload")
  async importSheet(@Me() me: CurrentUser, @UploadedFile() file?: UploadedSheet) {
    return this.attendance.importSheet(me, await parseSheet(file, FINGERPRINT_COLUMNS, FingerprintRow, byPersonDay), this.importRun);
  }

  /* ---- 7.5 · 7.6 · leaves ---- */
  @Get("leaves/mine")
  @SignedIn()
  myLeaves(@Me() me: CurrentUser) {
    return this.leaves.mine(me);
  }

  /** Anyone with a file asks for leave (personal: @SignedIn). */
  @Post("leaves")
  @SignedIn()
  ask(@Me() me: CurrentUser, @Body(new ZodPipe(LeaveAsk)) body: LeaveAsk) {
    return this.leaves.ask(me, body, this.run);
  }

  @Get("leaves")
  @Requires("hr", "view")
  @Part("hr", "tabLeaves") // the HR tab only («حسابي» reads /leaves/office)
  leaveList(@Me() me: CurrentUser) {
    return this.leaves.list(me);
  }

  /** The Office Manager: HR employees' own requests waiting for her (client 29/11); empty for anyone else. */
  @Get("leaves/office")
  @SignedIn()
  officeLeaves(@Me() me: CurrentUser) {
    return this.leaves.officeList(me);
  }

  @Get("leaves/:id/document")
  @Requires("hr", "view")
  @Part("hr", "tabLeaves")
  leaveDocument(@Me() me: CurrentUser, @Param("id") id: string) {
    return this.leaves.documentUrl(me, id);
  }

  /** Decided by whose turn it is (the service's `canDecide`): the assigned TL, HR, or — for an HR employee's own request — the
   *  Office Manager, who has no `hr` permission (client 29/11). The service refuses everyone else (403). */
  @Post("leaves/:id/approve")
  @SignedIn()
  approve(@Me() me: CurrentUser, @Param("id") id: string) {
    return this.leaves.approve(me, id, this.run);
  }

  @Post("leaves/:id/reject")
  @SignedIn()
  reject(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(LeaveReject)) body: { reason: string }) {
    return this.leaves.reject(me, id, body.reason, this.run);
  }

  @Get("leaves/calendar")
  @Requires("hr", "view")
  @Part("hr", "tabLeaves")
  calendar(@Me() me: CurrentUser, @Query(new ZodPipe(MonthQuery)) q: { month?: string }) {
    return this.leaves.calendar(me, q.month);
  }

  @Get("leaves/balances/export")
  @Requires("hr", "export")
  @Part("hr", "btnExport")
  async exportBalances(@Me() me: CurrentUser, @Query(new ZodPipe(BalancesQuery)) q: BalancesQuery, @Res() res: Response) {
    const r = await this.leaves.balancesReport(me, q);
    await sendXlsx(res, `أرصدة الإجازات ${r.from} - ${r.to}.xlsx`, [
      { header: "الموظف", value: (x: (typeof r.rows)[number]) => x.name, width: 24 }, { header: "القسم", value: (x) => x.department },
      ...r.types.flatMap((t) => [{ header: `${t} · الرصيد`, value: (x: (typeof r.rows)[number]) => x.byType[t]?.total }, { header: `${t} · الفترة دي`, value: (x: (typeof r.rows)[number]) => x.byType[t]?.month }, { header: `${t} · الباقي`, value: (x: (typeof r.rows)[number]) => x.byType[t]?.left }]),
    ], r.rows, "الأرصدة");
  }

  @Get("leaves/balances")
  @Requires("hr", "view")
  @Part("hr", "tabBalances")
  balances(@Me() me: CurrentUser, @Query(new ZodPipe(BalancesQuery)) q: BalancesQuery) {
    return this.leaves.balancesReport(me, q);
  }

  /* ---- 7.9 · the month's deductions, approved by HR for payroll ---- */
  @Get("deductions")
  @Requires("hr", "view")
  @Part("hr", "tabSavings")
  deductions(@Me() me: CurrentUser, @Query(new ZodPipe(MonthQuery)) q: { month?: string }) {
    return this.attendance.deductions(me, q.month);
  }

  /* ---- 7.11 · the ideal employee and the team fund ---- */
  @Get("ideal")
  @Requires("hr", "view")
  @Part("hr", "tabIdeal") // Employee Box; /ideal-kpi stays open: the KPIs page shows it too
  ideal(@Me() me: CurrentUser, @Query(new ZodPipe(MonthQuery)) q: { month?: string }) {
    return this.attendance.ideal(me, q.month);
  }

  /* ---- «الموظف المثالي» by KPIs (HR, 15/11) ---- */
  @Get("ideal-kpi")
  @Requires("hr", "view")
  idealKpi(@Me() me: CurrentUser) {
    return this.attendance.idealKpi(me);
  }

  /** HR only (hr: edit + approve, scope all): the Super Admin and a Team Leader can't. */
  @Post("deductions/approve")
  @Requires("hr", "edit")
  @Part("hr", "btnPenalty") // «موافقة التوفير»: the service already asks for «approve» too, the part's action
  approveDeductions(@Me() me: CurrentUser) {
    return this.attendance.approveDeductions(me, this.run);
  }

  /* ---- 7.7 · penalties ---- */
  @Get("penalties")
  @Requires("hr", "view")
  @Part("hr", "tabPenalties")
  penalties(@Me() me: CurrentUser, @Query(new ZodPipe(MonthQuery)) q: { month?: string }) {
    return this.care.penalties(me, q.month);
  }

  /** HR records (approved at once); a TL proposes for his team (hr: approve) and it waits for HR. */
  @Post("penalties")
  @Requires("hr", "approve")
  @Part("hr", "btnPenalty")
  addPenalty(@Me() me: CurrentUser, @Body(new ZodPipe(NewPenalty)) body: NewPenalty) {
    return this.care.addPenalty(me, body, this.run);
  }

  @Post("penalties/:id/approve")
  @Requires("hr", "edit")
  @Part("hr", "btnPenaltyDecide")
  approvePenalty(@Me() me: CurrentUser, @Param("id") id: string) {
    return this.care.decidePenalty(me, id, true, this.run);
  }

  @Post("penalties/:id/reject")
  @Requires("hr", "edit")
  @Part("hr", "btnPenaltyDecide")
  rejectPenalty(@Me() me: CurrentUser, @Param("id") id: string) {
    return this.care.decidePenalty(me, id, false, this.run);
  }

  @Delete("penalties/:id")
  @Requires("hr", "delete")
  @Part("hr", "btnDelete")
  removePenalty(@Me() me: CurrentUser, @Param("id") id: string) {
    return this.care.removePenalty(me, id, this.run);
  }

  /* ---- 7.8 · the 1-to-1 ---- */
  @Get("one-on-one/questions")
  @Requires("hr", "view")
  questions() {
    return this.care.questions();
  }

  @Put("one-on-one/questions")
  @Requires("hr", "edit")
  @Part("hr", "btnOneToOne")
  setQuestions(@Me() me: CurrentUser, @Body(new ZodPipe(OneQuestions)) body: { questions: string[] }) {
    return this.care.setQuestions(me, body.questions, this.run);
  }

  @Get("one-on-one/actions")
  @Requires("hr", "edit")
  @Part("hr", "tabPenalties") // «حل الـ HR» on «الجزاءات و1-to-1»
  actions(@Me() me: CurrentUser) {
    return this.care.actions(me);
  }

  @Post("one-on-one/:id/done")
  @Requires("hr", "edit")
  @Part("hr", "btnOneToOne")
  actionDone(@Me() me: CurrentUser, @Param("id") id: string) {
    return this.care.actionDone(me, id, this.run);
  }

  @Get("employees/:id/one-on-one")
  @Requires("hr", "view")
  @Part("hr", "tabEmployees", "tabToday") // the employee file, and «1-to-1» on today attendance
  oneOnOnes(@Me() me: CurrentUser, @Param("id") id: string) {
    return this.care.oneOnOnes(me, id);
  }

  @Post("employees/:id/one-on-one")
  @Requires("hr", "edit")
  @Part("hr", "btnOneToOne")
  addOneOnOne(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(NewOneOnOne)) body: NewOneOnOne) {
    return this.care.addOneOnOne(me, id, body, this.run);
  }

  /* ---- 7.4 · the Excuse ---- */
  @Get("excuses/mine")
  @SignedIn()
  myExcuses(@Me() me: CurrentUser) {
    return this.excuses.mine(me);
  }

  @Post("excuses")
  @SignedIn()
  askExcuse(@Me() me: CurrentUser, @Body(new ZodPipe(ExcuseAsk)) body: ExcuseAsk) {
    return this.excuses.ask(me, body, this.run);
  }

  @Get("excuses")
  @Requires("hr", "view")
  @Part("hr", "tabLeaves") // the HR tab only («حسابي» reads /excuses/office)
  excuseList(@Me() me: CurrentUser) {
    return this.excuses.list(me);
  }

  @Get("excuses/office")
  @SignedIn()
  officeExcuses(@Me() me: CurrentUser) {
    return this.excuses.officeList(me);
  }

  /** Decided by whose turn it is (the service's `canDecide`): the assigned TL, HR, or — for an HR employee's own request — the
   *  Office Manager, who has no `hr` permission (client 29/11). The service refuses everyone else (403). */
  @Post("excuses/:id/approve")
  @SignedIn()
  approveExcuse(@Me() me: CurrentUser, @Param("id") id: string) {
    return this.excuses.approve(me, id, this.run);
  }

  @Post("excuses/:id/reject")
  @SignedIn()
  rejectExcuse(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(LeaveReject)) body: { reason: string }) {
    return this.excuses.reject(me, id, body.reason, this.run);
  }
}
