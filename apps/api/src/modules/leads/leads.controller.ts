import { Body, Controller, Get, HttpCode, Param, Patch, Post, Put, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import { AddComment, ArchiveLead, AssignLead, TlComment, TlNoteInput, RecommendAnswers, UnitListInput, ChangeStage, CreateLead, DuplicateCheck, LeadFilters, LogRoles, SummaryQuery, UpdateLead, LeadBatch, LeadBatchArchive, LeadBatchEdit, LeadBatchIds, VisitInput, VisitOutcome, VisitUnitQuery, SentLeadsQuery, DailyCallsInput } from "@places/contracts";
import { ZodPipe } from "../../core/http/zod.pipe";
import { sendPdf } from "../../core/documents/documents.service";
import { sendXlsx, type ExcelColumn } from "../../core/http/excel";
import { Part, Requires } from "../../core/authz/requires.decorator";
import { needPart } from "../../core/authz/parts";
import { Me, type CurrentUser } from "../../core/auth/current-user.decorator";
import { z } from "zod";
import { SAFWAT_DEALS_CHANNEL } from "@places/domain";
import { LeadsService } from "./leads.service";

const SuggestQuery = z.object({ q: z.string().trim().max(120).default("") });

type ExportRow = Awaited<ReturnType<LeadsService["exportRows"]>>[number];
/** The demo's export columns (ui.js cols.leads). */
/** `field`: the column's field (M-09 · fields/leads.ts) — a hidden one isn't in the file (its values are blank anyway). */
const EXPORT: (ExcelColumn<ExportRow> & { field?: string })[] = [
  { header: "الكود", value: (r) => r.code }, { header: "الاسم", value: (r) => r.name, width: 24 }, { header: "الشركة", value: (r) => r.company, width: 20, field: "company" },
  { header: "الموبايل", value: (r) => r.phones, width: 26, field: "phones" }, { header: "الإيميل", value: (r) => r.email, width: 26, field: "email" }, { header: "Area", value: (r) => r.area, width: 18, field: "area" }, { header: "Type", value: (r) => r.type, field: "type" },
  { header: "النوع", value: (r) => r.propertyType, width: 16, field: "propertyType" }, // 14.6
  { header: "Space", value: (r) => r.space, field: "space" }, { header: "Budget", value: (r) => r.budget, field: "budget" }, { header: "Channel", value: (r) => r.channel, field: "channel" },
  { header: "نوع الـ Channel", value: (r) => r.channelType, width: 16, field: "channel" }, // 22 Nov
  { header: "Campaign", value: (r) => r.campaign, width: 20, field: "campaign" }, { header: "Sales", value: (r) => r.sales, width: 20 }, { header: "Stage", value: (r) => r.stage, width: 20 },
  { header: "Qualified", value: (r) => r.qualified }, { header: "Created", value: (r) => r.createdAt, width: 20 },
];

/**
 * Client 16/12 (Nancy): each tab of the leads list is a part of its own. The leads page reads one tab at a time —
 * «الليدز» (kind=client), «البروكرز» (kind=broker), «Safwat Deals» (that channel, no kind), «Done Deal» (doneDeal) — so
 * the tab asked for must be open. A call without a tab (the inventory's lead picker) isn't a tab's: not checked here.
 */
function needTab(me: CurrentUser, f: LeadFilters) {
  if (f.doneDeal) needPart(me, "leads", "tabDoneDeal");
  else if (f.kind === "broker") needPart(me, "leads", "tabBrokers");
  else if (f.kind === "client") needPart(me, "leads", "tabLeads");
  else if (f.channel === SAFWAT_DEALS_CHANNEL) needPart(me, "leads", "tabSafwat");
}

/** HTTP only: validate input, check the permission, call the service. No business logic here. */
@Controller("leads")
export class LeadsController {
  constructor(private readonly leads: LeadsService) {}

  @Get()
  @Requires("leads", "view")
  list(@Me() me: CurrentUser, @Query(new ZodPipe(LeadFilters)) f: LeadFilters) {
    needTab(me, f);
    return this.leads.list(me, f);
  }

  // before ":id", so these aren't read as a lead id
  @Get("duplicate-check")
  @Requires("leads", "create")
  duplicateCheck(@Me() me: CurrentUser, @Query(new ZodPipe(DuplicateCheck)) q: DuplicateCheck) {
    return this.leads.checkDuplicate(me, q);
  }

  @Get("board")
  @Requires("leads", "view")
  @Part("leads", "secKanban") // the Kanban view, read only by the leads page
  board(@Me() me: CurrentUser, @Query(new ZodPipe(LeadFilters)) f: LeadFilters) {
    needTab(me, f);
    return this.leads.board(me, f);
  }

  @Get("calls/mine")
  @Requires("leads", "view")
  @Part("leads", "secCallGoal") // the calls goal above the list is its only reader
  myCalls(@Me() me: CurrentUser) {
    return this.leads.myCalls(me);
  }

  /** «مكالماتي النهارده»: Telesales writes her day's total calls (client, 11 Nov). */
  @Put("calls/daily")
  @Requires("leads", "view")
  @Part("leads", "secCallGoal")
  setDailyCalls(@Me() me: CurrentUser, @Body(new ZodPipe(DailyCallsInput)) b: DailyCallsInput) {
    return this.leads.setDailyCalls(me, b);
  }

  /** The Visit form's unit search (1.9): whoever books visits on leads, even without the inventory page. */
  @Get("visit-units")
  @Requires("leads", "edit")
  @Part("leads", "btnShowings", "btnOptions") // the Showing form's units and the units tab's manual pick
  visitUnits(@Me() me: CurrentUser, @Query(new ZodPipe(VisitUnitQuery)) q: VisitUnitQuery) {
    return this.leads.visitUnits(me, q);
  }

  @Get("summary")
  @Requires("leads", "view")
  summary(@Me() me: CurrentUser, @Query(new ZodPipe(SummaryQuery)) q: SummaryQuery) {
    return this.leads.summary(me, q);
  }

  /** M-01 · Telesales' «اللي بعتيها»: hers only, without the salesperson's actions (client, 11 Nov). */
  @Get("sent")
  @Requires("leads", "create")
  @Part("leads", "tabSent")
  sent(@Me() me: CurrentUser, @Query(new ZodPipe(SentLeadsQuery)) q: SentLeadsQuery) {
    return this.leads.sent(me, q);
  }

  @Get("tabs")
  @Requires("leads", "view")
  tabs(@Me() me: CurrentUser, @Query(new ZodPipe(LeadFilters)) f: LeadFilters) {
    return this.leads.tabs(me, f);
  }

  /** «تقصد: …؟» under the search: the closest company names on the leads this person sees. */
  @Get("company-suggestions")
  @Requires("leads", "view")
  companySuggestions(@Me() me: CurrentUser, @Query(new ZodPipe(SuggestQuery)) q: z.infer<typeof SuggestQuery>) {
    return this.leads.companySuggestions(me, q.q);
  }

  @Get("options")
  @Requires("leads", "view")
  options(@Me() me: CurrentUser) {
    return this.leads.options(me);
  }

  /** «مين يشوف الـ Logs» (1.25): set from the lead's Logs tab by whoever manages access, like the demo. */
  @Put("log-roles")
  @Requires("access", "edit")
  setLogRoles(@Me() me: CurrentUser, @Body(new ZodPipe(LogRoles)) body: LogRoles) {
    return this.leads.setLogRoles(me, body);
  }

  /** «تصدير الليدز» (demo U.exportBtn · M-12): the filtered list as Excel. */
  @Get("export")
  @Requires("leads", "export")
  @Part("leads", "btnExport")
  async export(@Me() me: CurrentUser, @Query(new ZodPipe(LeadFilters)) f: LeadFilters, @Res() res: Response) {
    needTab(me, f); // the tab on screen is what's exported
    const hidden = me.fields.hidden("leads");
    await sendXlsx(res, "الليدز.xlsx", EXPORT.filter((c) => !c.field || !hidden.has(c.field)), await this.leads.exportRows(me, f), "الليدز");
  }

  /** The list's bulk bar: «حوّل لسيلز…» (also needs «leads: approve», checked in the service) and / or «غيّر المرحلة…». */
  @Post("batch")
  @HttpCode(200)
  @Requires("leads", "edit")
  @Part("leads", "btnBulkAssign")
  batch(@Me() me: CurrentUser, @Body(new ZodPipe(LeadBatch)) body: LeadBatch) {
    return this.leads.batch(me, body);
  }

  /** Client 14/12 «Bulk Edit»: the fields picked go to every ticked lead (each as its own «تعديل البيانات»). */
  @Post("batch/edit")
  @HttpCode(200)
  @Requires("leads", "edit")
  @Part("leads", "btnBulkAssign")
  batchEdit(@Me() me: CurrentUser, @Body(new ZodPipe(LeadBatchEdit)) body: LeadBatchEdit) {
    return this.leads.batchEdit(me, body.ids, body.fields);
  }

  /** Client 14/12 «امسح»: to the Trash («leads: delete», «يأرشف / يمسح» in the matrix). */
  @Post("batch/delete")
  @HttpCode(200)
  @Requires("leads", "delete")
  @Part("leads", "btnBulkArchive")
  batchDelete(@Me() me: CurrentUser, @Body(new ZodPipe(LeadBatchIds)) body: LeadBatchIds) {
    return this.leads.batchDelete(me, body.ids);
  }

  /** Client 14/12 · the Trash and «رجّع»: whoever may delete. */
  @Get("trash")
  @Requires("leads", "delete")
  @Part("leads", "tabTrash")
  trash(@Me() me: CurrentUser) {
    return this.leads.trash(me);
  }

  @Post("trash/restore")
  @HttpCode(200)
  @Requires("leads", "delete")
  @Part("leads", "tabTrash")
  restore(@Me() me: CurrentUser, @Body(new ZodPipe(LeadBatchIds)) body: LeadBatchIds) {
    return this.leads.restore(me, body.ids);
  }

  /** The bulk bar's «أرشفة». */
  @Post("batch/archive")
  @HttpCode(200)
  @Requires("leads", "delete")
  @Part("leads", "btnBulkArchive")
  batchArchive(@Me() me: CurrentUser, @Body(new ZodPipe(LeadBatchArchive)) body: LeadBatchArchive) {
    return this.leads.batchArchive(me, body.ids, body.to);
  }

  @Get(":id")
  @Requires("leads", "view")
  get(@Me() me: CurrentUser, @Param("id") id: string) {
    return this.leads.get(me, id);
  }

  @Get(":id/logs")
  @Requires("leads", "view") // plus the Logs rule in the service: the admin and the roles the admin picked
  @Part("leads", "drawerLogs")
  logs(@Me() me: CurrentUser, @Param("id") id: string) {
    return this.leads.logs(me, id);
  }

  /** «الوحدات» (2.12): the units that suit the client, narrowed by the answers on the lead. */
  @Get(":id/recommendations")
  @Requires("leads", "view")
  @Part("leads", "drawerUnits") // the drawer's units tab (and its count)
  recommendations(@Me() me: CurrentUser, @Param("id") id: string) {
    return this.leads.recommendations(me, id);
  }

  /** «جاوب عشان الـ Recommendations تقل» (M-03 3.2): the answers are saved on the lead. */
  // 1.33: «ملاحظة الـ Team Leader على الليد» (the service lets only the TL, the Sales Director and the admin write it)
  @Put(":id/tl-note")
  @Requires("leads", "edit")
  @Part("leads", "btnTlNote")
  setTlNote(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(TlNoteInput)) body: TlNoteInput) {
    return this.leads.setTlNote(me, id, body);
  }

  @Put(":id/answers")
  @Requires("leads", "edit")
  @Part("leads", "btnOptions")
  setAnswers(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(RecommendAnswers)) body: RecommendAnswers) {
    return this.leads.setAnswers(me, id, body);
  }

  /** «ابعت للعميل وسجّل كومنت» (2.13): the PDF of the picked units; the comment is written on the lead. */
  @Post(":id/unit-list")
  @HttpCode(200)
  @Requires("leads", "edit")
  @Part("leads", "btnOptions")
  async unitList(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(UnitListInput)) body: UnitListInput, @Res() res: Response) {
    const { name, pdf } = await this.leads.sendUnitList(me, id, body);
    sendPdf(res, name, pdf);
  }

  @Post(":id/calls")
  @Requires("leads", "edit")
  @Part("leads", "btnContact") // «اتصل» logs the call (client 2/12)
  logCall(@Me() me: CurrentUser, @Param("id") id: string) {
    return this.leads.logCall(me, id);
  }

  /** Nancy 16/12: a comment for the salesperson's Team Leader (the salesperson doesn't see it). */
  @Post(":id/tl-comment")
  @Requires("leads", "edit")
  @Part("leads", "btnTlComment")
  addTlComment(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(TlComment)) body: TlComment) {
    return this.leads.addTlComment(me, id, body);
  }

  @Post(":id/comments")
  @Requires("leads", "edit")
  @Part("leads", "btnStage", "btnKanbanDrag") // the Activity's comment, and «بعتله واتساب؟» after a No Answer from the drawer or the board
  addComment(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(AddComment)) body: AddComment) {
    return this.leads.addComment(me, id, body);
  }

  /** «Visit / Meeting جديدة» (1.9). */
  @Post(":id/visits")
  @Requires("leads", "edit")
  @Part("leads", "btnShowings")
  addVisit(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(VisitInput)) body: VisitInput) {
    return this.leads.addVisit(me, id, body);
  }

  @Put(":id/visits/:visitId")
  @Requires("leads", "edit")
  @Part("leads", "btnShowings")
  editVisit(@Me() me: CurrentUser, @Param("id") id: string, @Param("visitId") visitId: string, @Body(new ZodPipe(VisitInput)) body: VisitInput) {
    return this.leads.editVisit(me, id, visitId, body);
  }

  /** «Done» / «معملتهاش». */
  @Post(":id/visits/:visitId/outcome")
  @HttpCode(200)
  @Requires("leads", "edit")
  @Part("leads", "btnShowings")
  markVisit(@Me() me: CurrentUser, @Param("id") id: string, @Param("visitId") visitId: string, @Body(new ZodPipe(VisitOutcome)) body: VisitOutcome) {
    return this.leads.markVisit(me, id, visitId, body);
  }

  @Post()
  @Requires("leads", "create")
  @Part("leads", "btnNew") // the leads page's form (the calls page's has its own endpoint)
  create(@Me() me: CurrentUser, @Body(new ZodPipe(CreateLead)) body: CreateLead) {
    return this.leads.create(me, body);
  }

  /**
   * «اسحب الليد وحوّله» (1.14): Operations, the Sales Director and the admin («leads: approve», M-01 4.1) — and since
   * 14.7 the Team Leader inside his team; the service checks who (like the TL note below).
   */
  @Post(":id/assign")
  @HttpCode(200)
  @Requires("leads", "edit")
  @Part("leads", "btnReassign")
  assign(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(AssignLead)) body: AssignLead) {
    if (body.tlComment) needPart(me, "leads", "btnTlComment"); // the Team Leader's comment sent with the move
    return this.leads.assign(me, id, body);
  }

  /** «تعديل البيانات» (demo leads.js leadEdit). */
  @Put(":id")
  @Requires("leads", "edit")
  @Part("leads", "btnEditData")
  update(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(UpdateLead)) body: UpdateLead) {
    return this.leads.update(me, id, body);
  }

  /** «أرشفة» (demo leads.js leadArchive): «leads: delete» is «يأرشف / يمسح» in the permission matrix; to the tab picked (client 2/12). */
  @Post(":id/archive")
  @HttpCode(200)
  @Requires("leads", "delete")
  @Part("leads", "btnArchive")
  archive(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(ArchiveLead)) body: ArchiveLead) {
    return this.leads.toDraft(me, id, body.to);
  }

  @Patch(":id/stage")
  @Requires("leads", "edit")
  @Part("leads", "btnStage", "btnKanbanDrag") // the drawer's «غيّر المرحلة» and a drop on the Kanban
  changeStage(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(ChangeStage)) body: ChangeStage) {
    return this.leads.changeStage(me, id, body);
  }
}
