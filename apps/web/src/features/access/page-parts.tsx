"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { PARTS, PART_GROUPS, partNeeds, type ModuleKey, type PartDef } from "@places/domain";
import type { PersonPartsView, RolePartsView } from "@places/contracts";
import { api } from "@/lib/api";
import { useAction } from "@/components/ui";
import type { MatrixValue } from "./matrix";
import { Switch } from "./page-perms";

/**
 * Client 16/12 (Nancy) «مفروض تكون كل حاجة متفصلة»: under a page's buttons, each of its tabs, sections and buttons with
 * a switch of its own, grouped the way the page shows them (the list, the drawer…). Switching on a part whose action is
 * closed opens that part alone (the API closes the rest riding on it). For one person every switch is an exception over
 * the roles, marked like the other exceptions.
 */
export function PageParts({ roleKey, who, name, page, canEdit, actions, label }: {
  roleKey: string; who: string | null; name: string; page: ModuleKey; canEdit: boolean; actions: MatrixValue; label: (m: ModuleKey) => string;
}) {
  const t = useTranslations("access.pageMap");
  const locale = useLocale();
  const qc = useQueryClient();
  const run = useAction();
  const roleParts = useQuery({ queryKey: ["role-parts", roleKey], enabled: !who, queryFn: () => api.get<RolePartsView>(`/access/roles/${encodeURIComponent(roleKey)}/parts`) });
  const personParts = useQuery({ queryKey: ["user-parts", who], enabled: !!who, queryFn: () => api.get<PersonPartsView>(`/access/users/${who}/parts`) });
  const parts = PARTS[page];
  if (!parts.length) return null;
  if (who ? !personParts.data : !roleParts.data) return <p className="hint">{t("loading")}</p>;

  const isOpen = (p: PartDef): boolean => {
    if (who) return (personParts.data?.effective[page] ?? []).includes(p.key);
    const need = partNeeds(page, p);
    return (actions[need.module] ?? []).includes(need.action) && !(roleParts.data?.closed[page] ?? []).includes(p.key);
  };
  const differs = (p: PartDef) => !!who && personParts.data?.own[page]?.[p.key] !== undefined;
  const save = (changes: Record<string, boolean>) => run(async () => {
    if (who) {
      qc.setQueryData(["user-parts", who], await api.put<PersonPartsView>(`/access/users/${who}/parts`, { module: page, parts: changes }));
      await qc.invalidateQueries({ queryKey: ["user-perms", who] }); // opening a part may open its action for him
    } else {
      await api.put(`/access/roles/${encodeURIComponent(roleKey)}/parts`, { module: page, parts: changes });
      await Promise.all([qc.invalidateQueries({ queryKey: ["role-parts", roleKey] }), qc.invalidateQueries({ queryKey: ["roles"] })]);
    }
    await qc.invalidateQueries({ queryKey: ["me"] });
  }, who ? t("savedFor", { name }) : t("savedRole"));

  const groups = new Map<string, PartDef[]>();
  for (const p of parts) groups.set(p.in ?? "", [...(groups.get(p.in ?? "") ?? []), p]);
  const groupName = (g: string) => { const n = PART_GROUPS[page][g]; return n ? (locale === "en" ? n.en : n.ar) : label(page); };
  const needsText = (p: PartDef) => {
    const need = partNeeds(page, p);
    return need.module === page ? t(`parts.action.${need.action}`) : t("parts.actionOf", { action: t(`parts.action.${need.action}`), page: label(need.module) });
  };

  return (
    <div className="pm-parts">
      <div className="pm-parts-head"><b>{t("parts.title")}</b><small className="hint">{t("parts.hint")}</small></div>
      {[...groups].map(([g, list]) => (
        <section key={g || "page"} className="pm-group" aria-label={groupName(g)}>
          <header>
            <b>{groupName(g)}</b>
            <small className="hint">{t("parts.openCount", { open: list.filter(isOpen).length, all: list.length })}</small>
            <span className="spacer" />
            <button type="button" className="btn ghost sm" disabled={!canEdit || list.every(isOpen)} onClick={() => save(Object.fromEntries(list.map((p) => [p.key, true])))}>{t("parts.openAll")}</button>
            <button type="button" className="btn ghost sm" disabled={!canEdit || !list.some(isOpen)} onClick={() => save(Object.fromEntries(list.map((p) => [p.key, false])))}>{t("parts.closeAll")}</button>
          </header>
          <ul>
            {list.map((p) => {
              const open = isOpen(p);
              const text = locale === "en" ? p.en : p.ar;
              return (
                <li key={p.key} className={`pm-part${open ? "" : " off"}${differs(p) ? " ov" : ""}`}>
                  <span className={`chip pm-kind ${p.kind}`}>{t(`parts.kind.${p.kind}`)}</span>
                  <span className="pm-part-name">{text}<small className="hint">{needsText(p)}</small></span>
                  <Switch on={open} disabled={!canEdit} differs={differs(p)} label={text} onChange={(v) => save({ [p.key]: v })} small />
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      <p className="hint">{who ? t("parts.legendPerson") : t("parts.legendRole")}</p>
    </div>
  );
}
