"use client";
import { partDef, type ModuleKey } from "@places/domain";
import { useMe } from "@/lib/me";

/**
 * Client 16/12 (Nancy): a part on a page that doesn't open by the part's action today — «مهامي النهارده» (everyone's),
 * the Dashboard (the TL's page shows his team's cards whatever his grants, the owners' page every number), the KPI page
 * (the follower and the KPI watcher work without «kpis: edit»). There a part shuts what a rule closed, whether or not
 * the person has the action it rides on (`shut`). No rules = nothing changes. The API reads it the same way.
 */
export function usePartUnlessClosed(): (m: ModuleKey, key: string) => boolean {
  const { shut } = useMe();
  return (m, key) => !!partDef(m, key) && !shut(m, key);
}

/** The «home» parts: each block of «مهامي النهارده» and each Dashboard card. */
export function useHomePart(): (key: string) => boolean {
  const open = usePartUnlessClosed();
  return (key) => open("home", key);
}
