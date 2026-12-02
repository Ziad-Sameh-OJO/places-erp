import { Body, Controller, Get, HttpCode, Param, Post, Query, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { CallActionInput, CallSheetDecision, CallSheetInput, CallsQuery, CreateLead } from "@places/contracts";
import { ZodPipe } from "../../core/http/zod.pipe";
import { IMPORT_MAX_BYTES, type UploadedSheet } from "../../core/http/import";
import { Requires } from "../../core/authz/requires.decorator";
import { Me, type CurrentUser } from "../../core/auth/current-user.decorator";
import { CallsService } from "./calls.service";

const sheet = FileInterceptor("file", { limits: { fileSize: IMPORT_MAX_BYTES, files: 1 } });

/** Client 2/12 «الكولز»: HTTP and validation only; who sees and works which rows is the service's (scope, owner). */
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
  @UseInterceptors(sheet)
  parse(@UploadedFile() file: UploadedSheet | undefined) {
    return this.calls.parse(file);
  }

  @Post("sheets")
  @Requires("calls", "edit")
  addOwn(@Me() me: CurrentUser, @Body(new ZodPipe(CallSheetInput)) body: CallSheetInput) {
    return this.calls.addOwn(me, body);
  }

  @Post("sheets/:id/decide")
  @HttpCode(204)
  @Requires("calls", "approve")
  decide(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(CallSheetDecision)) body: CallSheetDecision) {
    return this.calls.decide(me, id, body);
  }

  @Post("rows/:id/action")
  @HttpCode(200)
  @Requires("calls", "edit")
  act(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(CallActionInput)) body: CallActionInput) {
    return this.calls.act(me, id, body);
  }

  @Post("rows/:id/lead")
  @Requires("calls", "edit")
  toLead(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(CreateLead)) body: CreateLead) {
    return this.calls.toLead(me, id, body);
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
