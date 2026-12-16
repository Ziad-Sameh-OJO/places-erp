import type { PartDef } from "../parts.ts";

type Extra = Partial<Pick<PartDef, "needs" | "of" | "in">>;
/** Short writers for the catalog: a tab, a section (a card or block of the page) and a button. */
export const tab = (key: string, ar: string, en: string, x: Extra = {}): PartDef => ({ key, kind: "tab", ar, en, ...x });
export const section = (key: string, ar: string, en: string, x: Extra = {}): PartDef => ({ key, kind: "section", ar, en, ...x });
export const button = (key: string, ar: string, en: string, x: Extra = {}): PartDef => ({ key, kind: "button", ar, en, ...x });

/** A module's parts and the names of the groups they sit in (`in`), for the tree on «الصلاحيات». */
export interface ModuleParts {
  readonly groups: Readonly<Record<string, { readonly ar: string; readonly en: string }>>;
  readonly parts: readonly PartDef[];
}
export const group = (ar: string, en: string) => ({ ar, en });
