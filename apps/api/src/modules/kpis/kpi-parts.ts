import { partDef } from "@places/domain";
import { partClosed } from "../../core/authz/parts";
import type { CurrentUser } from "../../core/auth/current-user.decorator";

/**
 * Client 16/12 (Nancy): the tabs and buttons of «مؤشرات الأداء» are parts («kpis»). The KPI endpoints are @SignedIn:
 * the card's owner, its follower and the KPI watcher (11.14) reach them without the action the part rides on (the
 * watcher runs the quarters without «kpis: edit»). So a part shuts what a rule closed, whether or not the person has the
 * action (`shut`); the service's own rules stay on top (no rules = nothing changes).
 */
export function kpiPartOpen(me: CurrentUser, key: string): boolean {
  return !!partDef("kpis", key) && !me.parts.shut("kpis", key);
}

/** Stops unless one of the parts is open (as above): a tab chosen by a query, an endpoint two tabs share. */
export function needKpiPart(me: CurrentUser, ...keys: [string, ...string[]]): void {
  if (!keys.some((k) => kpiPartOpen(me, k))) throw partClosed();
}
