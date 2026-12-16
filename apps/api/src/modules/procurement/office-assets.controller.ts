import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from "@nestjs/common";
import { OfficeAssetInput, OfficeBoyShiftInput } from "@places/contracts";
import { ZodPipe } from "../../core/http/zod.pipe";
import { Part, Requires } from "../../core/authz/requires.decorator";
import { Me, type CurrentUser } from "../../core/auth/current-user.decorator";
import { OfficeAssetsService } from "./office-assets.service";

/**
 * Client 16/12 (Nancy): the cards are the page's «أصول المكتب وجدول الأوفيس بوي» part, their changes its «إضافة وتعديل
 * الأصول والأوفيس بوي» button.
 * HTTP only. Everyone who sees procurement (the approvers, Nancy, the accountant) sees the register and the rota;
 * Mokhtar (procurement edit) and the admins keep them (M-08 3.1: «مين يكتبها: مختار»).
 */
@Controller("procurement")
export class OfficeAssetsController {
  constructor(private readonly office: OfficeAssetsService) {}

  @Get("office-assets")
  @Requires("procurement", "view")
  @Part("procurement", "secAssets") // the office cards, read only by the procurement page
  register() {
    return this.office.register();
  }

  @Post("office-assets")
  @Requires("procurement", "edit")
  @Part("procurement", "btnAssets")
  addAsset(@Me() me: CurrentUser, @Body(new ZodPipe(OfficeAssetInput)) body: OfficeAssetInput) {
    return this.office.addAsset(me, body);
  }

  @Post("office-assets/review")
  @HttpCode(201)
  @Requires("procurement", "edit")
  @Part("procurement", "btnAssets")
  markReviewed(@Me() me: CurrentUser) {
    return this.office.markReviewed(me);
  }

  @Patch("office-assets/:id")
  @Requires("procurement", "edit")
  @Part("procurement", "btnAssets")
  updateAsset(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(OfficeAssetInput)) body: OfficeAssetInput) {
    return this.office.updateAsset(me, id, body);
  }

  @Delete("office-assets/:id")
  @HttpCode(204)
  @Requires("procurement", "edit")
  @Part("procurement", "btnAssets")
  archiveAsset(@Me() me: CurrentUser, @Param("id") id: string) {
    return this.office.archiveAsset(me, id);
  }

  @Get("office-boys")
  @Requires("procurement", "view")
  @Part("procurement", "secAssets") // the office cards, read only by the procurement page
  shifts() {
    return this.office.shifts();
  }

  @Post("office-boys")
  @Requires("procurement", "edit")
  @Part("procurement", "btnAssets")
  addShift(@Me() me: CurrentUser, @Body(new ZodPipe(OfficeBoyShiftInput)) body: OfficeBoyShiftInput) {
    return this.office.addShift(me, body);
  }

  @Patch("office-boys/:id")
  @Requires("procurement", "edit")
  @Part("procurement", "btnAssets")
  updateShift(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(OfficeBoyShiftInput)) body: OfficeBoyShiftInput) {
    return this.office.updateShift(me, id, body);
  }

  @Delete("office-boys/:id")
  @HttpCode(204)
  @Requires("procurement", "edit")
  @Part("procurement", "btnAssets")
  removeShift(@Me() me: CurrentUser, @Param("id") id: string) {
    return this.office.removeShift(me, id);
  }
}
