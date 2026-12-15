"use client";
import { useState, type ReactNode } from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { MODULES, normalizeActions, type Action, type ModuleKey } from "@places/domain";
import type { Paged } from "@places/contracts";
import { useTranslations } from "next-intl";
import { api } from "@/lib/api";
import { NAV, SECTIONS, type NavSection } from "@/lib/nav";
import { Chip, Note, Tabs, useAction } from "@/components/ui";
import { Matrix, type MatrixValue } from "./matrix";
import type { RoleRow, UserRow } from "./types";

interface PermView { effective: MatrixValue; editable: boolean }

/** The sidebar section a module sits in; the «Seats» parts go with «Seats» (admin). */
const sectionOf = (m: ModuleKey): NavSection => (m.startsWith("sheets_") ? "admin" : m === "owners" ? "sales" : (NAV as Partial<Record<string, { section: NavSection }>>)[m]?.section ?? "");
const GROUPS = SECTIONS.map((s) => ({ section: s, modules: MODULES.filter((m) => sectionOf(m) === s) })).filter((g) => g.modules.length);

/**
 * Client 10/12 (Nancy): a role shows who holds it; its permissions go to everyone in it or to some of them only
 * (a personal exception, as on «المستخدمين»), and the modules come grouped like the sidebar, one section open at a time.
 */
export function RolePerms({ role, editable, onSaveRole, presets }: { role: RoleRow; editable: boolean; onSaveRole: (changes: MatrixValue) => void; presets?: ReactNode }) {
  const t = useTranslations("access.roles");
  const tNav = useTranslations("nav.sections");
  const qc = useQueryClient();
  const run = useAction();
  const members = useQuery({ queryKey: ["role-members", role.key], queryFn: () => api.get<Paged<UserRow>>(`/access/users?role=${encodeURIComponent(role.key)}&pageSize=100`) });
  const [target, setTarget] = useState<"all" | "some">("all");
  const [picked, setPicked] = useState<string[]>([]);
  const [open, setOpen] = useState<NavSection | null>(GROUPS[0]?.section ?? null);
  const people = (members.data?.items ?? []).filter((u) => u.status !== "DISABLED");
  const chosen = target === "some" ? picked.filter((id) => people.some((p) => p.id === id)) : [];
  const perms = useQueries({ queries: chosen.map((id) => ({ queryKey: ["user-perms", id], queryFn: () => api.get<PermView>(`/access/users/${id}/permissions`) })) });
  const ready = perms.every((p) => p.data);
  // several people: a box is ticked when every one of them has it
  const shared: MatrixValue = Object.fromEntries(MODULES.map((m) => [m, ready && perms.length ? perms.reduce<Action[]>((acc, p, i) => {
    const mine = p.data!.effective[m] ?? [];
    return i === 0 ? [...mine] : acc.filter((a) => mine.includes(a));
  }, []) : []]));
  const value = target === "all" ? role.permissions : shared;
  const canEdit = target === "all" ? editable : chosen.length > 0 && ready && perms.every((p) => p.data!.editable);

  // what was ticked / unticked, applied to each person's own actions (their other boxes stay as they are)
  function savePeople(changes: MatrixValue) {
    void run(async () => {
      for (const p of perms) {
        const id = chosen[perms.indexOf(p)]!;
        const body: MatrixValue = {};
        for (const [m, next] of Object.entries(changes) as [ModuleKey, Action[]][]) {
          const before = value[m] ?? [], mine = p.data!.effective[m] ?? [];
          const add = next.filter((a) => !before.includes(a)), drop = before.filter((a) => !next.includes(a));
          body[m] = normalizeActions(next.length ? [...mine.filter((a) => !drop.includes(a)), ...add] : []);
        }
        qc.setQueryData(["user-perms", id], await api.patch<PermView>(`/access/users/${id}/permissions`, body));
      }
      await qc.invalidateQueries({ queryKey: ["me"] });
    }, t("savedPeople", { count: chosen.length }));
  }
  const toggle = (id: string) => setPicked((x) => (x.includes(id) ? x.filter((y) => y !== id) : [...x, id]));
  const openCount = (mods: readonly ModuleKey[]) => mods.filter((m) => (value[m] ?? []).length).length;

  return (
    <div className="role-perms">
      <div className="role-who">
        <b>{t("members", { count: people.length })}</b>
        {!members.data ? <span className="hint">{t("loading")}</span> : people.length === 0 ? <span className="hint">{t("membersNone")}</span>
          : <div className="chips">{people.map((u) => target === "some"
            ? <button key={u.id} type="button" className={`chip pick${chosen.includes(u.id) ? " on" : ""}`} aria-pressed={chosen.includes(u.id)} onClick={() => toggle(u.id)}>{u.employee?.name ?? u.email}</button>
            : <Chip key={u.id} plain>{u.employee?.name ?? u.email}</Chip>)}</div>}
      </div>
      <div className="role-target">
        <span className="hint">{t("applyTo")}</span>
        <Tabs value={target} onChange={setTarget} items={[["all", t("applyAll")], ["some", t("applySome")]]} />
      </div>
      {target === "all" && presets /* «ابدأ بـ» sets the whole role */}
      {target === "some" && (chosen.length === 0 ? <Note>{t("pickHint")}</Note> : <Note kind="warn">{t("someNote", { count: chosen.length })}</Note>)}
      {(target === "all" || chosen.length > 0) && (
        <div className="perm-groups">
          {GROUPS.map((g) => (
            <details key={g.section || "main"} open={open === g.section} onToggle={(e) => { if ((e.currentTarget as HTMLDetailsElement).open) setOpen(g.section); else if (open === g.section) setOpen(null); }}>
              <summary><b>{g.section ? tNav(g.section) : t("sectionMain")}</b><span className="spacer" /><small className="hint">{t("sectionOpen", { open: openCount(g.modules), total: g.modules.length })}</small></summary>
              {open === g.section && (!ready ? <p className="hint">{t("loading")}</p>
                : <Matrix value={value} {...(target === "some" ? { base: role.permissions } : {})} editable={canEdit} modules={g.modules} onChange={target === "all" ? onSaveRole : savePeople} />)}
            </details>
          ))}
        </div>
      )}
      {target === "some" && chosen.length > 0 && <p className="hint">{t("legend")}</p>}
    </div>
  );
}
