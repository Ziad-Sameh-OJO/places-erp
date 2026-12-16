import { Body, Controller, Delete, Get, HttpCode, Param, Put, Post, Query } from "@nestjs/common";
import { RentedTabInput, UnitFilters } from "@places/contracts";
import { ZodPipe } from "../../core/http/zod.pipe";
import { Part, Requires } from "../../core/authz/requires.decorator";
import { Me, type CurrentUser } from "../../core/auth/current-user.decorator";
import { RentedTabsService } from "./rented-tabs.service";

/**
 * HTTP only. Everyone who sees the inventory sees the tabs; Manar and Randa (inventory edit) change them — client 16/12
 * (Nancy): changing them is the sheet's «تعديل تابات المناطق والإيجار» part.
 */
@Controller("inventory/rented-tabs")
export class RentedTabsController {
  constructor(private readonly tabs: RentedTabsService) {}

  @Get()
  @Requires("inventory", "view")
  list(@Me() me: CurrentUser, @Query(new ZodPipe(UnitFilters)) f: UnitFilters) {
    return this.tabs.list(me, f);
  }

  @Post()
  @Requires("inventory", "edit")
  @Part("inventory", "btnAreaTabs")
  create(@Me() me: CurrentUser, @Body(new ZodPipe(RentedTabInput)) body: RentedTabInput) {
    return this.tabs.create(me, body);
  }

  @Put(":id")
  @Requires("inventory", "edit")
  @Part("inventory", "btnAreaTabs")
  update(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(RentedTabInput)) body: RentedTabInput) {
    return this.tabs.update(me, id, body);
  }

  @Delete(":id")
  @HttpCode(204)
  @Requires("inventory", "edit")
  @Part("inventory", "btnAreaTabs")
  remove(@Me() me: CurrentUser, @Param("id") id: string) {
    return this.tabs.remove(me, id);
  }
}
