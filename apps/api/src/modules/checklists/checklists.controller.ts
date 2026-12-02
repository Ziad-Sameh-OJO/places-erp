import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put } from "@nestjs/common";
import { ChecklistInput, ChecklistItemInput, ChecklistMarkInput, ChecklistOrderInput } from "@places/contracts";
import { ZodPipe } from "../../core/http/zod.pipe";
import { SignedIn } from "../../core/authz/requires.decorator";
import { Me, type CurrentUser } from "../../core/auth/current-user.decorator";
import { ChecklistsService } from "./checklists.service";

/** Client 2/12 · «Checklist» on «مهامي النهارده»: personal, so signed in is enough; the service scopes everything to me. */
@Controller("me/checklists")
export class ChecklistsController {
  constructor(private readonly lists: ChecklistsService) {}

  @Get() @SignedIn()
  mine(@Me() me: CurrentUser) { return this.lists.mine(me.id); }

  @Post() @SignedIn()
  create(@Me() me: CurrentUser, @Body(new ZodPipe(ChecklistInput)) b: ChecklistInput) { return this.lists.create(me.id, b); }

  @Put("order") @SignedIn() @HttpCode(204)
  order(@Me() me: CurrentUser, @Body(new ZodPipe(ChecklistOrderInput)) b: ChecklistOrderInput) { return this.lists.order(me.id, b.ids); }

  @Patch(":id") @SignedIn() @HttpCode(204)
  update(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(ChecklistInput)) b: ChecklistInput) { return this.lists.update(me.id, id, b); }

  @Delete(":id") @SignedIn() @HttpCode(204)
  archive(@Me() me: CurrentUser, @Param("id") id: string) { return this.lists.archive(me.id, id); }

  @Post(":id/items") @SignedIn()
  addItem(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(ChecklistItemInput)) b: ChecklistItemInput) { return this.lists.addItem(me.id, id, b); }

  @Put(":id/items/order") @SignedIn() @HttpCode(204)
  orderItems(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(ChecklistOrderInput)) b: ChecklistOrderInput) { return this.lists.orderItems(me.id, id, b.ids); }

  @Patch(":id/items/:itemId") @SignedIn() @HttpCode(204)
  updateItem(@Me() me: CurrentUser, @Param("id") id: string, @Param("itemId") itemId: string, @Body(new ZodPipe(ChecklistItemInput)) b: ChecklistItemInput) {
    return this.lists.updateItem(me.id, id, itemId, b);
  }

  @Delete(":id/items/:itemId") @SignedIn() @HttpCode(204)
  removeItem(@Me() me: CurrentUser, @Param("id") id: string, @Param("itemId") itemId: string) { return this.lists.removeItem(me.id, id, itemId); }

  /** this period's tick / count */
  @Put(":id/items/:itemId/mark") @SignedIn() @HttpCode(204)
  mark(@Me() me: CurrentUser, @Param("id") id: string, @Param("itemId") itemId: string, @Body(new ZodPipe(ChecklistMarkInput)) b: ChecklistMarkInput) {
    return this.lists.mark(me.id, id, itemId, b);
  }
}
