import { Body, Controller, Get, HttpCode, Param, Post, Res } from "@nestjs/common";
import type { Response } from "express";
import { ListOfOptionsInput, ShortlistInput } from "@places/contracts";
import { ZodPipe } from "../../core/http/zod.pipe";
import { Part, Requires } from "../../core/authz/requires.decorator";
import { Me, type CurrentUser } from "../../core/auth/current-user.decorator";
import { sendDoc } from "../inventory/unit-documents.controller";
import { LeadUnitsService } from "./lead-units.service";

/** 14.8 – 14.11 · the lead's units log, its Short list, and a List of options recorded on it. HTTP only. */
@Controller("leads/:id")
export class LeadUnitsController {
  constructor(private readonly units: LeadUnitsService) {}

  @Get("unit-journey")
  @Requires("leads", "view")
  @Part("leads", "drawerUnits") // client 16/12 (Nancy): the lead drawer's units tab is its only reader
  journey(@Me() me: CurrentUser, @Param("id") id: string) {
    return this.units.journey(me, id);
  }

  @Post("shortlist")
  @HttpCode(200)
  @Requires("leads", "edit")
  @Part("leads", "btnOptions") // the units tab's «ترشيح يدوي»
  shortlist(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(ShortlistInput)) body: ShortlistInput) {
    return this.units.shortlist(me, id, body);
  }

  /** client 10/12 · «اللستات اللي اتنزلت»: the file of a List sent before, a short link to it */
  @Get("lists/:stepId/file")
  @Requires("leads", "view")
  @Part("leads", "drawerUnits")
  listFile(@Me() me: CurrentUser, @Param("id") id: string, @Param("stepId") stepId: string) {
    return this.units.listFile(me, id, stepId);
  }

  /** 14.9 · from the inventory's «List of options»; the service also checks «inventory: view». No leads part: the inventory page sends it. */
  @Post("options-list")
  @HttpCode(200)
  @Requires("leads", "edit")
  optionsList(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(ListOfOptionsInput)) body: ListOfOptionsInput, @Res() res: Response) {
    return sendDoc(res, this.units.listOfOptions(me, id, body));
  }
}
