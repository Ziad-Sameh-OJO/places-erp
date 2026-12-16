"use client";
import { canEditSetting } from "@places/domain";
import { useMe } from "@/lib/me";

/**
 * M-13 4.1 «may change this setting», with client 16/12 (Nancy): what «master: edit» opens goes through the part
 * «تعديل الإعدادات» (master · btnEdit), as the API reads it; a list's own editors (#186) and the keys of «access: edit»
 * don't ride on it. No rule = the same as `canSet` in lib/me.
 */
export function useCanSet(): (key: string) => boolean {
  const { me, can, part } = useMe();
  return (key) => !!me && canEditSetting(key, { roles: me.roles, masterEdit: part("master", "btnEdit"), accessEdit: can("access", "edit") });
}
