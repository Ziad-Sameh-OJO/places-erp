import { Body, Controller, Get, HttpCode, Param, Post, Query, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { CallActionInput, CallResultInput, CallSendInput, CallSheetDecision, CallSheetInput, CallsQuery, CreateLead, DraftCallInput, QuickCallInput, UpdateLead } from "@places/contracts";
import { ZodPipe } from "../../core/http/zod.pipe";
import { IMPORT_MAX_BYTES, type UploadedSheet } from "../../core/http/import";
import { Part, Requires, SignedIn } from "../../core/authz/requires.decorator";
import { Me, type CurrentUser } from "../../core/auth/current-user.decorator";
import { CallsService } from "./calls.service";

const sheet = FileInterceptor("file", { limits: { fileSize: IMPORT_MAX_BYTES, files: 1 } });

/**
 * Client 2/12 «الكولز»: HTTP and validation only; who sees and works which rows is the service's (scope, owner).
 * Client 16/12 (Nancy): each button of the page is a part of its own (@Part, on top of @Requires); the tab asked for by
 * «?tab=» is checked in the service.
 */
@Controller("calls")
export class CallsController {
  constructor(private readonly calls: CallsService) {}

  @Get()
  @Requires("calls", "view")
  page(@Me() me: CurrentUser, @Query(new ZodPipe(CallsQuery)) q: CallsQuery) {
    return this.calls.page(me, q);
  }

  /** An Excel / CSV of numbers read into rows, for the person to check before sending (the salesperson or Manar). */
  @Post("parse")
  @HttpCode(200)
  @Requires("calls", "edit")
  @Part("calls", "btnUpload")
  @UseInterceptors(sheet)
  parse(@UploadedFile() file: UploadedSheet | undefined) {
    return this.calls.parse(file);
  }

  @Post("sheets")
  @Requires("calls", "edit")
  @Part("calls", "btnUpload")
  addOwn(@Me() me: CurrentUser, @Body(new ZodPipe(CallSheetInput)) body: CallSheetInput) {
    return this.calls.addOwn(me, body);
  }

  @Post("sheets/:id/decide")
  @HttpCode(204)
  @Requires("calls", "approve")
  @Part("calls", "btnApprove")
  decide(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(CallSheetDecision)) body: CallSheetDecision) {
    return this.calls.decide(me, id, body);
  }

  @Post("rows/:id/action")
  @HttpCode(200)
  @Requires("calls", "edit")
  @Part("calls", "btnResult")
  act(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(CallActionInput)) body: CallActionInput) {
    return this.calls.act(me, id, body);
  }

  @Post("rows/:id/lead")
  @Requires("calls", "edit")
  @Part("calls", "btnResult")
  toLead(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(CreateLead)) body: CreateLead) {
    return this.calls.toLead(me, id, body);
  }

  /** Client 14/12 «+ رقم»: one line by hand, shown at once. */
  @Post("quick")
  @Requires("calls", "edit")
  @Part("calls", "btnAddNumber")
  addQuick(@Me() me: CurrentUser, @Body(new ZodPipe(QuickCallInput)) body: QuickCallInput) {
    return this.calls.addQuick(me, body);
  }

  /** Her picker: the salespeople (the service checks «inventory: approve» or «Not Active: approve»). */
  @Get("sellers")
  @SignedIn()
  sellers(@Me() me: CurrentUser) {
    return this.calls.sellers(me);
  }

  /** Client 14/12 «From inventory»: Manar sends units (their owners' numbers) to a salesperson. */
  @Post("send/units")
  @Requires("inventory", "approve") @Part("inventory", "btnToCalls") // client 16/12: the units sheet's own button
  sendUnits(@Me() me: CurrentUser, @Body(new ZodPipe(CallSendInput)) body: CallSendInput) {
    return this.calls.send(me, "units", body);
  }

  /** … or Not Active rows. */
  @Post("send/notactive")
  @Requires("notactive", "approve") @Part("notactive", "btnToCalls")
  sendNotActive(@Me() me: CurrentUser, @Body(new ZodPipe(CallSendInput)) body: CallSendInput) {
    return this.calls.send(me, "notactive", body);
  }

  /** His answer on a number from the inventory: No Answer · Not True · Done (+ feedback); straight to the Not Active. */
  @Post("rows/:id/result")
  @HttpCode(200)
  @Requires("calls", "edit")
  @Part("calls", "btnResult")
  result(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(CallResultInput)) body: CallResultInput) {
    return this.calls.result(me, id, body);
  }

  /** A call / feedback on a Draft lead from the Calls page. */
  @Post("drafts/:leadId/action")
  @HttpCode(204)
  @Requires("calls", "edit")
  @Part("calls", "btnResult")
  draftAct(@Me() me: CurrentUser, @Param("leadId") leadId: string, @Body(new ZodPipe(DraftCallInput)) body: DraftCallInput) {
    return this.calls.draftAct(me, leadId, body);
  }

  /** «حوّلها لليدز بتاعتي»: his edits (optional), then the lead joins his own leads. */
  @Post("drafts/:leadId/move")
  @HttpCode(200)
  @Requires("calls", "edit")
  @Part("calls", "btnDraftMove")
  moveDraft(@Me() me: CurrentUser, @Param("leadId") leadId: string, @Body() body: unknown) {
    const edits = body && typeof body === "object" && "edits" in body && (body as { edits?: unknown }).edits ? UpdateLead.parse((body as { edits: unknown }).edits) : undefined;
    return this.calls.moveDraft(me, leadId, edits);
  }
}

/**
 * The inventory team answers a List request with a sheet of numbers: a List request is a ticket, so the tickets'
 * permission guards it (like «ابعت»), and the service lets only the team that prepares Lists in.
 */
@Controller("inventory/list-requests")
export class ListNumbersController {
  constructor(private readonly calls: CallsService) {}

  @Post(":id/numbers")
  @Requires("tickets", "edit")
  send(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(CallSheetInput)) body: CallSheetInput) {
    return this.calls.fromListRequest(me, id, body);
  }

  /** The same Excel reading for the inventory team, who don't open the Calls page. */
  @Post("parse-numbers")
  @HttpCode(200)
  @Requires("tickets", "edit")
  @UseInterceptors(sheet)
  parse(@UploadedFile() file: UploadedSheet | undefined) {
    return this.calls.parse(file);
  }
}
