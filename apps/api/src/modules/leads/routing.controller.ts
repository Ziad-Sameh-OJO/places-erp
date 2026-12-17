import { Body, Controller, Get, Put, Query } from "@nestjs/common";
import { AreaRouteQuery, RoutingCell, SalesLineInput } from "@places/contracts";
import { ZodPipe } from "../../core/http/zod.pipe";
import { Part, Requires } from "../../core/authz/requires.decorator";
import { Me, type CurrentUser } from "../../core/auth/current-user.decorator";
import { RoutingService } from "./routing.service";

/**
 * HTTP only. «قواعد الليدز والتوزيع» is the «settings» module of the matrix (إعدادات التوزيع). Client 16/12 (Nancy): its
 * «التوزيع» tab and «تعديل التوزيع والروتيشن» are parts of their own (@Part); the new-lead form's «بتروح لـ» isn't.
 */
@Controller("leads/routing")
export class RoutingController {
  constructor(private readonly routing: RoutingService) {}

  @Get()
  @Requires("settings", "view")
  @Part("settings", "tabRouting")
  view() {
    return this.routing.view();
  }

  /** 1.30: the new-lead form's «بتروح لـ: …» — whoever may add a lead, not only whoever reads the settings. */
  @Get("area")
  @Requires("leads", "create")
  forArea(@Query(new ZodPipe(AreaRouteQuery)) q: AreaRouteQuery) {
    return this.routing.forArea(q.area, q.type);
  }

  /** Client 17/12: «بيع بس / إيجار بس / الاتنين» for a salesperson — the same right as editing the routing. */
  @Put("line")
  @Requires("settings", "edit")
  @Part("settings", "btnEditRouting")
  setLine(@Me() me: CurrentUser, @Body(new ZodPipe(SalesLineInput)) body: SalesLineInput) {
    return this.routing.setLine(me, body);
  }

  @Put()
  @Requires("settings", "edit")
  @Part("settings", "btnEditRouting")
  set(@Me() me: CurrentUser, @Body(new ZodPipe(RoutingCell)) body: RoutingCell) {
    return this.routing.set(me, body);
  }
}
