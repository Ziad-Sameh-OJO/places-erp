import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from "@nestjs/common";
import { AdCountInput, AdCountsQuery } from "@places/contracts";
import { ZodPipe } from "../../core/http/zod.pipe";
import { Part, Requires } from "../../core/authz/requires.decorator";
import { Me, type CurrentUser } from "../../core/auth/current-user.decorator";
import { AdCountsService } from "./ad-counts.service";

/** HTTP only. client 29/11 · «عدد الإعلانات» per channel, typed by marketing for the owners' dashboard. */
@Controller("marketing/ad-counts")
export class AdCountsController {
  constructor(private readonly ads: AdCountsService) {}

  @Get()
  @Requires("marketing", "view")
  @Part("marketing", "tabDashboard") // the ad counts card sits on the Dashboard tab
  list(@Query(new ZodPipe(AdCountsQuery)) q: AdCountsQuery) {
    return this.ads.list(q.month);
  }

  @Post()
  @Requires("marketing", "create")
  @Part("marketing", "btnCampaign")
  add(@Me() me: CurrentUser, @Body(new ZodPipe(AdCountInput)) body: AdCountInput) {
    return this.ads.add(me, body);
  }

  @Patch(":id")
  @Requires("marketing", "edit")
  @Part("marketing", "btnCampaign", "btnCampaignEdit") // «أرقام الإعلانات» rides on create; whoever edits campaigns keeps editing them
  edit(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(AdCountInput)) body: AdCountInput) {
    return this.ads.edit(me, id, body);
  }

  @Delete(":id")
  @HttpCode(204)
  @Requires("marketing", "delete")
  @Part("marketing", "btnDelete")
  remove(@Me() me: CurrentUser, @Param("id") id: string) {
    return this.ads.remove(me, id);
  }
}
