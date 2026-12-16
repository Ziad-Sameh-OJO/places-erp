import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Action, ModuleKey } from "@places/domain";
import { IS_PUBLIC } from "../auth/public.decorator";
import { PART, REQUIRES } from "./requires.decorator";
import { partClosed } from "./parts";
import type { CurrentUser } from "../auth/current-user.decorator";

/** Deny by default: an endpoint without @Requires is forbidden, so a forgotten check fails safe. */
@Injectable()
export class PoliciesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext) {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()])) return true;
    const need = this.reflector.getAllAndOverride<{ module: ModuleKey | readonly ModuleKey[]; action: Action } | "signed-in">(REQUIRES, [ctx.getHandler(), ctx.getClass()]);
    if (!need) throw new ForbiddenException();
    const user: CurrentUser = ctx.switchToHttp().getRequest().user;
    if (need !== "signed-in") {
      const modules: readonly ModuleKey[] = typeof need.module === "string" ? [need.module] : need.module;
      if (!modules.some((m) => user.grants.can(m, need.action))) throw new ForbiddenException();
    }
    // client 16/12: the part of the page behind this endpoint must be open for him too
    const part = this.reflector.getAllAndOverride<{ module: ModuleKey; keys: string[] }>(PART, [ctx.getHandler(), ctx.getClass()]);
    if (part && !part.keys.some((k) => user.parts.open(part.module, k))) throw partClosed();
    return true;
  }
}
