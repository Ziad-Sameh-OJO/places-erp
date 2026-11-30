import { Body, Controller, Get, HttpCode, Param, Put } from "@nestjs/common";
import { OwnerDataAccessInput } from "@places/contracts";
import { ZodPipe } from "../../core/http/zod.pipe";
import { SignedIn } from "../../core/authz/requires.decorator";
import { Me, type CurrentUser } from "../../core/auth/current-user.decorator";
import { OwnerDataService } from "./owner-data.service";

/** HTTP only. Client 29/11 «مين يشوف بيانات الملاك»: the service lets Manar and the Super Admin in, by role (403 otherwise). */
@Controller("inventory/owner-data-access")
export class OwnerDataController {
  constructor(private readonly ownerData: OwnerDataService) {}

  @Get()
  @SignedIn()
  list(@Me() me: CurrentUser) {
    return this.ownerData.list(me);
  }

  @Put(":userId")
  @HttpCode(204)
  @SignedIn()
  set(@Me() me: CurrentUser, @Param("userId") userId: string, @Body(new ZodPipe(OwnerDataAccessInput)) body: OwnerDataAccessInput) {
    return this.ownerData.set(me, userId, body.on);
  }
}
