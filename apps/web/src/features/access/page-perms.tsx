"use client";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { FIELDS, MODULES, MODULE_LABEL, normalizeActions, type Action, type FieldMode, type FieldRules, type ModuleKey } from "@places/domain";
import type { Paged, PersonFieldsView } from "@places/contracts";
import { api } from "@/lib/api";
import { NAV, SECTIONS, type NavSection } from "@/lib/nav";
import { serverText } from "@/lib/server-text";
import { Icon, Note, useAction } from "@/components/ui";
import type { MatrixValue } from "./matrix";
import type { RoleRow, UserRow } from "./types";
import { PageParts } from "./page-parts";

interface PermView { fromRoles: MatrixValue; effective: MatrixValue; editable: boolean }
type Nav = Partial<Record<string, { icon: string; section: NavSection }>>;

/** The sidebar section a page sits in; the «Seats» parts go with «Seats» (admin). */
const sectionOf = (m: ModuleKey): NavSection => (m.startsWith("sheets_") ? "admin" : m === "owners" ? "sales" : (NAV as Nav)[m]?.section ?? "");
const iconOf = (m: ModuleKey) => ((NAV as Nav)[m === "owners" ? "clients" : m]?.icon ?? (m.startsWith("sheets_") ? "list" : "file")) as Parameters<typeof Icon>[0]["name"];
const GROUPS = SECTIONS.map((s) => ({ section: s, modules: MODULES.filter((m) => sectionOf(m) === s && m !== "contracts") })).filter((g) => g.modules.length); // «Contracts & collection» is cancelled (client 14/12)
/** The page's buttons, in the order a page shows them; «view» is the page itself (its switch sits on the header). */
const BUTTONS = ["create", "edit", "approve", "delete", "import", "export"] as const satisfies readonly Action[];
/** How a column behaves for him, from the most closed: gone, seen only, changed. */
const MODES: FieldMode[] = ["hide", "read", "show"];

/** A believable sample for a column, so the page reads like the real one without real data in it. */
function sample(key: string, row: number): string {
  const k = key.toLowerCase();
  if (/phone|mobile|whats/.test(k)) return row ? "0100 •••• 512" : "0111 •••• 908";
  if (/email/.test(k)) return row ? "client@mail.com" : "sales@mail.com";
  if (/date|at$|day|due/.test(k)) return row ? "12/12" : "14/12";
  if (/price|amount|total|salary|value|commission|budget|cost|paid|rent|down|yield/.test(k)) return row ? "1,250,000" : "850,000";
  if (/name|client|owner|agent|by|sales|employee/.test(k)) return row ? "عميل تجريبي" : "اسم تجريبي";
  if (/status|stage|result|type/.test(k)) return row ? "Pending" : "Done";
  return row ? "—" : "•••";
}

/**
 * Client 14/12 (Nancy): «الصلاحيات» the way the pages look. Pick the whole role or one person in it, then a page as it
 * sits in the sidebar; the page shows with sample rows, a switch on its header (does he open it), one on each button
 * (add, edit, approve, delete, import, export) and one on each column (hidden, seen only, changed). For one person
 * every switch is an exception over his roles (the buttons on «المستخدمين» › الصلاحيات, the columns his own).
 * Client 16/12: under the buttons, the page's parts (tabs, sections, buttons) each with its own switch (PageParts).
 */
export function PagePerms({ role, editable, onSaveRole }: { role: RoleRow; editable: boolean; onSaveRole: (changes: MatrixValue) => void }) {
  const t = useTranslations("access.pageMap");
  const tNav = useTranslations("nav");
  const qc = useQueryClient();
  const run = useAction();
  const [who, setWho] = useState<string | null>(null); // null = everyone in the role
  const [page, setPage] = useState<ModuleKey>("leads");
  const members = useQuery({ queryKey: ["role-members", role.key], queryFn: () => api.get<Paged<UserRow>>(`/access/users?role=${encodeURIComponent(role.key)}&pageSize=100`) });
  const people = (members.data?.items ?? []).filter((u) => u.status !== "DISABLED");
  const person = people.find((p) => p.id === who) ?? null;
  const perms = useQuery({ queryKey: ["user-perms", who], enabled: !!person, queryFn: () => api.get<PermView>(`/access/users/${who}/permissions`) });
  const roleFields = useQuery({ queryKey: ["role-fields", role.key], enabled: !person, queryFn: () => api.get<FieldRules>(`/access/roles/${role.key}/fields`) });
  const personFields = useQuery({ queryKey: ["user-fields", who], enabled: !!person, queryFn: () => api.get<PersonFieldsView>(`/access/users/${who}/fields`) });

  const actions: MatrixValue = person ? perms.data?.effective ?? {} : role.permissions;
  const base: MatrixValue | null = person ? perms.data?.fromRoles ?? {} : null;
  const fields = (person ? personFields.data?.effective : roleFields.data) ?? {};
  const own = person ? personFields.data?.own ?? {} : {};
  const ready = person ? !!perms.data && !!personFields.data : !!roleFields.data;
  const canEdit = person ? editable && !!perms.data?.editable : editable;
  const label = (m: ModuleKey) => ((NAV as Nav)[m] ? tNav(`modules.${m}.label` as never) : serverText(MODULE_LABEL[m] ?? m));
  const name = person?.employee?.name ?? person?.email ?? "";

  const has = (m: ModuleKey, a: Action) => (actions[m] ?? []).includes(a);
  const setAction = (a: Action, on: boolean) => {
    const now = actions[page] ?? [];
    const next = normalizeActions(a === "view" && !on ? [] : on ? [...now, a] : now.filter((x) => x !== a));
    if (!person) return onSaveRole({ [page]: next });
    void run(async () => {
      qc.setQueryData(["user-perms", who], await api.patch<PermView>(`/access/users/${who}/permissions`, { [page]: next }));
      await qc.invalidateQueries({ queryKey: ["me"] });
    }, t("savedFor", { name }));
  };
  const setField = (key: string, mode: FieldMode) => run(async () => {
    if (person) {
      const roles = personFields.data?.fromRoles[page]?.[key] ?? "show";
      qc.setQueryData(["user-fields", who], await api.put<PersonFieldsView>(`/access/users/${who}/fields`, { module: page, rules: { [key]: mode === roles ? null : mode } }));
    } else {
      const next = Object.fromEntries(Object.entries({ ...(fields[page] ?? {}), [key]: mode }).filter(([, m]) => m !== "show"));
      await api.put(`/access/roles/${role.key}/fields`, { module: page, rules: next });
      await qc.invalidateQueries({ queryKey: ["role-fields", role.key] });
    }
    await qc.invalidateQueries({ queryKey: ["me"] });
  }, person ? t("savedFor", { name }) : t("savedRole"));

  const open = has(page, "view");
  const cols = FIELDS[page] ?? [];
  const differs = (a: Action) => !!base && has(page, a) !== (base[page] ?? []).includes(a);

  return (
    <div className="page-perms">
      <div className="role-who">
        <b>{t("who")}</b>
        <div className="chips">
          <button type="button" className={`chip pick${!person ? " on" : ""}`} aria-pressed={!person} onClick={() => setWho(null)}>{t("everyone", { count: people.length })}</button>
          {!members.data ? <span className="hint">{t("loading")}</span> : people.map((u) => (
            <button key={u.id} type="button" className={`chip pick${who === u.id ? " on" : ""}`} aria-pressed={who === u.id} onClick={() => setWho(u.id)}>{u.employee?.name ?? u.email}</button>
          ))}
        </div>
        {person ? <Note kind="warn">{t("personNote", { name })}</Note> : <Note>{t("roleNote")}</Note>}
      </div>

      <div className="pm-layout">
        <nav className="pm-side" aria-label={t("pages")}>
          {GROUPS.map((g) => (
            <div key={g.section || "main"}>
              {g.section && <div className="pm-sec">{tNav(`sections.${g.section}` as never)}</div>}
              {g.modules.map((m) => (
                <button key={m} type="button" className={`pm-item${page === m ? " on" : ""}${has(m, "view") ? "" : " off"}`} aria-current={page === m} onClick={() => setPage(m)}>
                  <Icon name={iconOf(m)} /><span>{label(m)}</span>
                  <small>{has(m, "view") ? t("openShort") : t("closedShort")}</small>
                </button>
              ))}
            </div>
          ))}
        </nav>

        <section className="pm-page" aria-label={label(page)}>
          {!ready ? <p className="hint">{t("loading")}</p> : <>
            <header className="pm-head">
              <span className="pm-icon"><Icon name={iconOf(page)} /></span>
              <div><h3>{label(page)}</h3><small className="hint">{person ? t("asSeenBy", { name }) : t("asSeenByRole", { role: serverText(role.label) })}</small></div>
              <span className="spacer" />
              <Switch on={open} disabled={!canEdit || page === "home"} differs={differs("view")} label={t("openPage")} onChange={(v) => setAction("view", v)} />
            </header>

            {!open && <Note>{person ? t("closedFor", { name }) : t("closedForRole")}</Note>}
            {/* client 16/12: each tab, section and button on its own; one switched on opens the page with it alone */}
            {!open && <PageParts roleKey={role.key} who={person ? person.id : null} name={name} page={page} canEdit={canEdit} actions={actions} label={label} />}
            {open && <>
              <div className="pm-toolbar">
                {BUTTONS.map((a) => (
                  <div key={a} className={`pm-btn${has(page, a) ? "" : " off"}${differs(a) ? " ov" : ""}`}>
                    <span className={`btn sm${a === "create" ? "" : " ghost"}`} aria-hidden>{t(`button.${a}`)}</span>
                    <Switch on={has(page, a)} disabled={!canEdit} differs={differs(a)} label={t(`button.${a}`)} onChange={(v) => setAction(a, v)} small />
                  </div>
                ))}
              </div>

              <PageParts roleKey={role.key} who={person ? person.id : null} name={name} page={page} canEdit={canEdit} actions={actions} label={label} />

              {cols.length === 0 ? <Note>{t("noColumns")}</Note> : (
                <div className="tbl-wrap pm-table">
                  <table>
                    <thead>
                      <tr>{cols.map((f) => {
                        const mode: FieldMode = f.locked ? "show" : fields[page]?.[f.key] ?? "show";
                        const mine = person && own[page]?.[f.key] !== undefined;
                        return (
                          <th key={f.key} className={`pm-col ${mode}${mine ? " ov" : ""}`}>
                            <span className="pm-col-name">{serverText(f.label)}</span>
                            <div className="seg" role="group" aria-label={t("columnOf", { field: serverText(f.label) })}>
                              {MODES.map((m) => (
                                <button key={m} type="button" aria-pressed={mode === m} disabled={!canEdit || !!f.locked} onClick={() => mode !== m && setField(f.key, m)}>{t(`mode.${m}`)}</button>
                              ))}
                            </div>
                          </th>
                        );
                      })}</tr>
                    </thead>
                    <tbody>
                      {[0, 1].map((r) => (
                        <tr key={r}>{cols.map((f) => {
                          const mode: FieldMode = f.locked ? "show" : fields[page]?.[f.key] ?? "show";
                          return <td key={f.key} className={`pm-col ${mode}`}>{mode === "hide" ? <span className="hint">{t("hiddenCell")}</span> : sample(f.key, r)}{mode === "read" && <Icon name="lock" />}</td>;
                        })}</tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="hint">{person ? t("legendPerson") : t("legendRole")}</p>
            </>}
          </>}
        </section>
      </div>
    </div>
  );
}

export function Switch({ on, disabled, differs, label, onChange, small }: { on: boolean; disabled?: boolean; differs?: boolean; label: string; onChange: (on: boolean) => void; small?: boolean }) {
  const t = useTranslations("access.pageMap");
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled}
      className={`pm-switch${on ? " on" : ""}${small ? " sm" : ""}${differs ? " ov" : ""}`} onClick={() => onChange(!on)}>
      <span className="knob" /><span className="txt">{on ? t("on") : t("off")}</span>
    </button>
  );
}

