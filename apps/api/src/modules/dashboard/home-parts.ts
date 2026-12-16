import { partDef } from "@places/domain";
import { partClosed } from "../../core/authz/parts";
import type { CurrentUser } from "../../core/auth/current-user.decorator";

/**
 * Client 16/12 (Nancy): each block of «مهامي النهارده» and each Dashboard card is a part of «home». These pages don't
 * open by the part's action today — the TL's page shows his team's cards whatever his module grants (TL_SEES), the
 * owners' page every number, and «مهامي النهارده» is everyone's — so a part shuts what a rule closed, whether or not the
 * person has the action it rides on (`shut`). With no rules nothing changes for anyone.
 */
export function homePartOpen(me: CurrentUser, key: string): boolean {
  return !!partDef("home", key) && !me.parts.shut("home", key);
}

/** For a personal endpoint behind one block: stops unless one of the parts is open (as above). */
export function needHomePart(me: CurrentUser, ...keys: [string, ...string[]]): void {
  if (!keys.some((k) => homePartOpen(me, k))) throw partClosed();
}
