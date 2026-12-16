import { ForbiddenException } from "@nestjs/common";
import type { ModuleKey } from "@places/domain";
import type { CurrentUser } from "../auth/current-user.decorator";

/** The refusal when a part of a page is closed for the person (client 16/12). */
export const partClosed = () => new ForbiddenException("الجزء ده من الصفحة مقفول عندك");

/** For a service: stops unless one of the parts is open for the person (a tab chosen by a query, a shared endpoint). */
export function needPart(me: CurrentUser, module: ModuleKey, ...keys: [string, ...string[]]): void {
  if (!keys.some((k) => me.parts.open(module, k))) throw partClosed();
}
