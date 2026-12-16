import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import { sendPdf } from "../../core/documents/documents.service";
import {
  ActivityInput, ActivityResultInput, KpiBandsInput, KpiCopyInput, KpiCopyManyInput, KpiDeliveryInput, KpiFollowerInput, KpiItemsInput, KpiNewCardInput, KpiPayInput, KpiPlanInput, KpiScope, KpiValueInput,
  KpiWatchInput, KpiSheetFieldsInput, KpiBonusInput, periodOf,
} from "@places/contracts";
import { ZodPipe } from "../../core/http/zod.pipe";
import { Part, Requires, SignedIn } from "../../core/authz/requires.decorator";
import { Me, type CurrentUser } from "../../core/auth/current-user.decorator";
import { KpisService } from "./kpis.service";
import { needKpiPart } from "./kpi-parts";

/**
 * HTTP only. The card endpoints are @SignedIn: who may see or change a card depends on the card itself (its owner, its
 * follower, the KPI watcher), so the service decides. Money, the bands, the watchers and the quarter close need their grant.
 * Client 16/12 (Nancy): the page's tabs and buttons are parts too (kpi-parts.ts: a rule closes them, the owner's own
 * card stays his — «كارتي» and the Dashboard read `scope=me` and `/home/kpis`, never closed here).
 */
@Controller("kpis")
export class KpisController {
  constructor(private readonly kpis: KpisService) {}

  @Get("board")
  @SignedIn()
  board(@Me() me: CurrentUser, @Query(new ZodPipe(KpiScope)) q: KpiScope) {
    // «فريقي» and «كل الشركة» are tabs; the company's cards also list who has a card when a card's items are copied
    if (q.scope === "team") needKpiPart(me, "tabTeam");
    if (q.scope === "all") needKpiPart(me, "tabCompany", "btnManage");
    return this.kpis.board(me, q.scope, periodOf(q));
  }

  @Get("company")
  @SignedIn()
  company(@Me() me: CurrentUser) {
    needKpiPart(me, "tabCompany", "tabSettings"); // «كل الشركة» and «الإعدادات» both read it
    return this.kpis.company(me);
  }

  @Get("log")
  @SignedIn()
  log(@Me() me: CurrentUser) {
    needKpiPart(me, "tabReports");
    return this.kpis.log(me);
  }

  @Get("cards/:id")
  @SignedIn()
  card(@Me() me: CurrentUser, @Param("id") id: string) {
    return this.kpis.card(me, id);
  }

  @Post("cards")
  @SignedIn()
  createCard(@Me() me: CurrentUser, @Body(new ZodPipe(KpiNewCardInput)) body: KpiNewCardInput) {
    return this.kpis.createCard(me, body.employeeId, body.copyFrom);
  }

  @Put("cards/:id/items")
  @SignedIn()
  saveItems(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(KpiItemsInput)) body: KpiItemsInput) {
    return this.kpis.saveItems(me, id, body);
  }

  @Patch("cards/:id/items/:itemId/value")
  @HttpCode(204)
  @SignedIn()
  setValue(@Me() me: CurrentUser, @Param("id") id: string, @Param("itemId") itemId: string, @Body(new ZodPipe(KpiValueInput)) body: KpiValueInput) {
    return this.kpis.setValue(me, id, itemId, body.value);
  }

  @Post("cards/:id/items/:itemId/deliveries")
  @HttpCode(204)
  @SignedIn()
  deliver(@Me() me: CurrentUser, @Param("id") id: string, @Param("itemId") itemId: string, @Body(new ZodPipe(KpiDeliveryInput)) body: KpiDeliveryInput) {
    return this.kpis.deliver(me, id, itemId, body);
  }

  @Get("deliveries/:id/file")
  @SignedIn()
  deliveryFile(@Me() me: CurrentUser, @Param("id") id: string) {
    return this.kpis.deliveryFile(me, id);
  }

  @Patch("cards/:id/follower")
  @HttpCode(204)
  @SignedIn()
  setFollower(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(KpiFollowerInput)) body: KpiFollowerInput) {
    return this.kpis.setFollower(me, id, body.followerId);
  }

  @Patch("cards/:id/plan")
  @HttpCode(204)
  @SignedIn()
  setPlan(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(KpiPlanInput)) body: KpiPlanInput) {
    return this.kpis.setPlan(me, id, body.plan);
  }

  @Post("cards/:id/approve")
  @HttpCode(204)
  @SignedIn()
  approve(@Me() me: CurrentUser, @Param("id") id: string) {
    return this.kpis.approve(me, id);
  }

  @Post("cards/:id/copy")
  @SignedIn()
  copy(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(KpiCopyInput)) body: KpiCopyInput) {
    return this.kpis.copyCard(me, id, body.toEmployeeId);
  }

  /** client 14/12: the card's items to a whole role, department, or everyone (the service checks who may) */
  @Post("cards/:id/copy-many")
  @SignedIn()
  copyMany(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(KpiCopyManyInput)) body: KpiCopyManyInput) {
    return this.kpis.copyMany(me, id, body);
  }

  @Patch("cards/:id/pay")
  @HttpCode(204)
  @Requires("kpis", "edit")
  @Part("kpis", "btnPay")
  setPay(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(KpiPayInput)) body: KpiPayInput) {
    return this.kpis.setPay(me, id, body);
  }

  // the bands, the sheet's lines and awards and the watchers live in the «الإعدادات» tab
  @Put("bands")
  @HttpCode(204)
  @Requires("kpis", "edit")
  @Part("kpis", "tabSettings")
  setBands(@Me() me: CurrentUser, @Body(new ZodPipe(KpiBandsInput)) body: KpiBandsInput) {
    return this.kpis.setBands(me, body);
  }

  /** 11.18: the quarterly sheet's lines and award rules. */
  @Put("sheet/fields")
  @HttpCode(204)
  @Requires("kpis", "edit")
  @Part("kpis", "tabSettings")
  setSheetFields(@Me() me: CurrentUser, @Body(new ZodPipe(KpiSheetFieldsInput)) body: KpiSheetFieldsInput) {
    return this.kpis.setSheetFields(me, body.fields);
  }

  @Post("sheet/bonuses")
  @Requires("kpis", "edit")
  @Part("kpis", "tabSettings")
  addBonus(@Me() me: CurrentUser, @Body(new ZodPipe(KpiBonusInput)) body: KpiBonusInput) {
    return this.kpis.addBonus(me, body);
  }

  @Delete("sheet/bonuses/:id")
  @HttpCode(204)
  @Requires("kpis", "edit")
  @Part("kpis", "tabSettings")
  removeBonus(@Me() me: CurrentUser, @Param("id") id: string) {
    return this.kpis.removeBonus(me, id);
  }

  @Put("watchers")
  @HttpCode(204)
  @Requires("kpis", "edit")
  @Part("kpis", "tabSettings")
  setWatchers(@Me() me: CurrentUser, @Body(new ZodPipe(KpiWatchInput)) body: KpiWatchInput) {
    return this.kpis.setWatchers(me, body.userIds);
  }

  @Post("quarter/close")
  @HttpCode(204)
  @Requires("kpis", "approve")
  @Part("kpis", "btnClose")
  closeQuarter(@Me() me: CurrentUser) {
    return this.kpis.closeQuarter(me);
  }

  /** 11.7: the Office Manager approves the closed quarter's sheets and they're emailed. */
  @Post("quarter/sheets")
  @Requires("kpis", "approve")
  @Part("kpis", "btnClose")
  approveSheets(@Me() me: CurrentUser) {
    return this.kpis.approveSheets(me);
  }

  @Get("cards/:id/sheet")
  @SignedIn()
  async sheet(@Me() me: CurrentUser, @Param("id") id: string, @Res() res: Response) {
    const { name, pdf } = await this.kpis.sheet(me, id);
    sendPdf(res, name, pdf);
  }

  /** 11.13 «نشاطاتي»: each person's own Farming / Approach. */
  @Get("activities")
  @SignedIn()
  activities(@Me() me: CurrentUser) {
    return this.kpis.activities(me);
  }

  @Post("activities")
  @HttpCode(204)
  @SignedIn()
  addActivity(@Me() me: CurrentUser, @Body(new ZodPipe(ActivityInput)) body: ActivityInput) {
    return this.kpis.addActivity(me, body);
  }

  @Post("activities/:id/result")
  @HttpCode(204)
  @SignedIn()
  activityResult(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(ActivityResultInput)) body: ActivityResultInput) {
    return this.kpis.activityResult(me, id, body);
  }

  @Post("quarter/next")
  @SignedIn()
  startQuarter(@Me() me: CurrentUser) {
    needKpiPart(me, "tabSettings"); // «ابدأ ربع جديد» sits in «الإعدادات» (the watcher keeps it without «kpis: edit»)
    return this.kpis.startQuarter(me);
  }
}
