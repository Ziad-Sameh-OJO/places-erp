"use client";
import { useQuery } from "@tanstack/react-query";
import { canEditSetting, fieldAccess, keepsCompaniesSheet, type Action, type FieldMode, type FieldRules, type ModuleKey } from "@places/domain";
import { api } from "./api";

export interface Me {
  id: string; employeeId: string | null; name: string; email: string; emailNotifications: boolean; roles: string[]; roleLabels: string[]; scope: string; permissions: Partial<Record<ModuleKey, Action[]>>; fields: FieldRules;
  /** client 16/12: each page's open parts (tabs, sections, buttons) */
  parts: Partial<Record<ModuleKey, string[]>>;
  /** …and the parts a rule closed whatever the action (see `shut` in @places/domain) */
  shut: Partial<Record<ModuleKey, string[]>>;
  /** client 29/11: Manar opened the owners' data (owner name / phone) to this person */
  ownerData: boolean;
  /** client 17/12: still on the company's default password — the screens show only «make your password» (the rest is left out) */
  ownPasswordFirst?: boolean;
  /** 12.15 «حسابي» */
  profile: { phone: string | null; department: string | null; teamLeader: string | null; lastLoginAt: string | null; passwordChangedAt: string | null; photoId: string | null };
}

/** The signed-in person and what they may do. Hiding buttons is for comfort; the API checks every call. */
export function useMe() {
  const q = useQuery({ queryKey: ["me"], queryFn: () => api.get<Me>("/auth/me"), staleTime: 60_000 });
  const can = (m: ModuleKey, a: Action = "view") => !!q.data?.permissions?.[m]?.includes(a);
  /**
   * Client 16/12 (Nancy): one part of a page — a tab, a section, a button (PARTS in @places/domain) — open for him.
   * Several keys = any of them. The API checks the same part.
   */
  const part = (m: ModuleKey, ...keys: string[]) => keys.some((k) => !!q.data?.parts?.[m]?.includes(k));
  /** closed by a rule whatever the action: for what some people see without the action the part rides on */
  const shut = (m: ModuleKey, key: string) => !!q.data?.shut?.[m]?.includes(key);
  /** M-13 4.1: may change this setting (its department's manager, the Super Admin) — the API checks the same rule. */
  // client 16/12: «الإعدادات»'s edit button is a part of its own (the API reads it the same way)
  const canSet = (key: string) => !!q.data && canEditSetting(key, { roles: q.data.roles, masterEdit: can("master", "edit") && part("master", "btnEdit"), accessEdit: can("access", "edit") });
  /** A page in the menu: a module's page by its «view»; «Seats» by the view of any of its three parts; «شيت الشركات» (1.20) is the sheet's keepers' and the lead importers' */
  // client 14/12 (Nancy): «Contracts & collection» is cancelled — off the sidebar, the search and its page, for everyone
  const opens = (page: string) => (page === "contracts" ? false : page === "sheets" ? can("sheets_accounts") || can("sheets_folders") || can("sheets_profile") : page === "events" || page === "dashboard" ? !!q.data : page === "companies" ? keepsCompaniesSheet(q.data?.roles ?? []) || can("leads", "import") : page === "clients" ? can("clients") || can("owners") : can(page as ModuleKey));
  return { me: q.data, can, part, shut, canSet, opens, loading: q.isPending };
}

/**
 * M-09 field permissions for one module: what the person sees of each field (the API already blanks the hidden ones and
 * keeps the read-only ones on save): `hidden` = columns, rows and inputs to leave out; `edits(key)` = an input not locked.
 */
export function useFields(module: ModuleKey): { mode: (key: string) => FieldMode; hidden: ReadonlySet<string>; shows: (key: string) => boolean; edits: (key: string) => boolean } {
  const { me } = useMe();
  const a = fieldAccess(me?.fields ?? {});
  const hidden = a.hidden(module), fixed = a.fixed(module);
  return { mode: (k) => a.mode(module, k), hidden, shows: (k) => !hidden.has(k), edits: (k) => !fixed.has(k) };
}
