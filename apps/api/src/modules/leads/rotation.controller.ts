import { Body, Controller, Delete, Get, Put } from "@nestjs/common";
import { RotationOrder } from "@places/contracts";
import { ZodPipe } from "../../core/http/zod.pipe";
import { Part, Requires } from "../../core/authz/requires.decorator";
import { Me, type CurrentUser } from "../../core/auth/current-user.decorator";
import { RotationService } from "./rotation.service";

/**
 * HTTP only. «ترتيب الروتيشن النهارده» (1.23) is part of the routing settings («settings» in the matrix): client 16/12
 * (Nancy), it sits on the «التوزيع» tab and changes with «تعديل التوزيع والروتيشن» (@Part).
 */
@Controller("leads/rotation")
export class RotationController {
  constructor(private readonly rotation: RotationService) {}

  @Get()
  @Requires("settings", "view")
  @Part("settings", "tabRouting")
  view() {
    return this.rotation.view();
  }

  @Put()
  @Requires("settings", "edit")
  @Part("settings", "btnEditRouting")
  set(@Me() me: CurrentUser, @Body(new ZodPipe(RotationOrder)) body: RotationOrder) {
    return this.rotation.set(me, body.ids);
  }

  @Delete()
  @Requires("settings", "edit")
  @Part("settings", "btnEditRouting")
  reset(@Me() me: CurrentUser) {
    return this.rotation.reset(me);
  }
}
