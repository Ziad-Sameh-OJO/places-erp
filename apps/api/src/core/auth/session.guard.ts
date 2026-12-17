import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { BEFORE_OWN_PASSWORD, IS_PUBLIC } from "./public.decorator";
import { AuthService } from "./auth.service";
import { SESSION_COOKIE } from "./auth.controller";
import { GrantsService } from "../authz/grants.service";

export const OWN_PASSWORD_FIRST = "اعمل باسورد خاص بيك الأول";

/** Closed by default: every endpoint needs a valid session unless it is marked @Public(). */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly auth: AuthService, private readonly grants: GrantsService) {}

  async canActivate(ctx: ExecutionContext) {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest();
    const user = await this.auth.resolve(req.cookies?.[SESSION_COOKIE]);
    if (!user) throw new UnauthorizedException();
    // client 17/12: on the default password nothing opens until he makes his own
    if (user.defaultPassword && !this.reflector.getAllAndOverride<boolean>(BEFORE_OWN_PASSWORD, [ctx.getHandler(), ctx.getClass()]))
      throw new ForbiddenException(OWN_PASSWORD_FIRST);
    req.user = await this.grants.currentUser(user.id);
    return true;
  }
}
