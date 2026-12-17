"use client";
import { useNewParam } from "@/lib/new-param";
import { type ReactNode, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Paged, UserStatusCounts } from "@places/contracts";
import { DASHBOARD_LAYOUTS, type ModuleKey, canSendReset } from "@places/domain";
import { api } from "@/lib/api";
import { useFields, useMe } from "@/lib/me";
import { DateInput, Avatar, Chip, ExportButton, Field, Icon, Modal, Note, onFormSubmit, Table, useAction, useConfirm, useToast } from "@/components/ui";
import type { IconName } from "@places/ui";
import { KpiTile } from "@/components/blocks";
import { Matrix, type MatrixValue } from "./matrix";
import { STATUS, type RoleRow, type UserRow } from "./types";
import { useTranslations } from "next-intl";
import { dayTime } from "@/lib/format";
import { serverText } from "@/lib/server-text";

const fmt = (iso: string | null) => (iso ? dayTime(iso) : "—");

/** M-09 users: search (name, email, mobile, department — 5.2), filter, new account (activation email), edit, exceptions, stop / unlock / resend / reset. */
export function UsersTab() {
  const t = useTranslations("access.users");
  const tStatus = useTranslations("access.status");
  const qc = useQueryClient();
  const run = useAction();
  const ask = useConfirm();
  const { me, part } = useMe();
  const fields = useFields("access"); // M-09: hidden fields' columns and filters aren't there (the API blanks them)
  // client 16/12 (Nancy): «حساب جديد» (and stopping one), «تعديل حساب» and «تصدير» are parts (open only with their
  // action; the API checks the same parts)
  const edit = part("access", "btnUserEdit");
  const stop = part("access", "btnUserNew"); // M-09 4.1: HR adds and stops accounts
  const exports = part("access", "btnExport");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [dept, setDept] = useState("");
  const [page, setPage] = useState(1);
  const [form, setForm] = useState<UserRow | "new" | null>(null);
  useNewParam("1", () => setForm("new"), stop); // «جديد ← مستخدم جديد» (0.16)
  const [perms, setPerms] = useState<UserRow | null>(null);
  const [handover, setHandover] = useState<UserRow | null>(null);
  const [dash, setDash] = useState<UserRow | null>(null);
  const filters = { ...(q ? { q } : {}), ...(status ? { status } : {}), ...(dept ? { department: dept } : {}) };
  const qs = new URLSearchParams({ page: String(page), pageSize: "25", ...filters });
  const depts = useQuery({ queryKey: ["users", "departments"], queryFn: () => api.get<string[]>("/access/users/departments") });
  const users = useQuery({ queryKey: ["users", qs.toString()], queryFn: () => api.get<Paged<UserRow>>(`/access/users?${qs}`), placeholderData: keepPreviousData });
  const counts = useQuery({ queryKey: ["users", "counts"], queryFn: () => api.get<UserStatusCounts>("/access/users/counts") }).data;
  const refresh = () => qc.invalidateQueries({ queryKey: ["users"] });
  const act = (u: UserRow, path: string, ok: string) => run(async () => { await api.post(`/access/users/${u.id}/${path}`); await refresh(); }, ok);
  const pages = users.data ? Math.max(1, Math.ceil(users.data.total / users.data.pageSize)) : 1;

  // 12.13 · demo admin.js: the four status cards; a click filters the table to that status
  const card = (k: UserRow["status"], icon: IconName, tone?: "ok" | "warn" | "bad") => (
    <KpiTile key={k} label={t(`cards.${k}.label`)} value={counts ? counts[k] : "…"} sub={t(`cards.${k}.sub`)} icon={icon} {...(tone ? { tone } : {})} onClick={() => { setStatus(k); setPage(1); }} />
  );
  return (
    <>
      <div className="kpis sm">{card("ACTIVE", "users", "ok")}{card("INVITED", "send", "warn")}{card("LOCKED", "lock", "bad")}{card("DISABLED", "x")}</div>
      <div className="toolbar">
        <label className="search"><Icon name="search" /><input type="search" placeholder={t("searchPlaceholder")} value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} aria-label={t("search")} /></label>
        <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} aria-label={t("status")}>
          <option value="">{t("allStatuses")}</option>{(Object.keys(STATUS) as UserRow["status"][]).map((k) => <option key={k} value={k}>{tStatus(k)}</option>)}
        </select>
        {fields.shows("department") && <select value={dept} onChange={(e) => { setDept(e.target.value); setPage(1); }} aria-label={t("department")}>
          <option value="">{t("allDepartments")}</option>{depts.data?.map((d) => <option key={d} value={d}>{serverText(d)}</option>)}
        </select>}
        <span className="spacer" />
        <span className="hint">{t("count", { count: users.data?.total ?? 0 })}</span>
        {exports && <ExportButton module="access" path="/access/users/export" query={new URLSearchParams(filters)} filename={t("exportFile")} />}
        {exports && <ExportButton module="access" path="/access/report/permissions" filename={t("permsReportFile")} label={t("permsReport")} />}
        {stop && <button className="btn" onClick={() => setForm("new")}>{t("newAccount")}</button>}
      </div>
      <section className="card">
      <Table head={[t("head.person"), t("head.roles"), ...(fields.shows("department") ? [t("head.department")] : []), t("head.status"), ...(fields.shows("lastLoginAt") ? [t("head.lastLogin")] : []), ""]} empty={t("empty")}
        rows={(users.data?.items ?? []).map((u) => {
          const tone = STATUS[u.status];
          return [
            <span className="who" key="w"><Avatar id={u.id} name={u.employee?.name ?? u.email} sm /><span><b>{u.employee?.name ?? "—"}</b>{u.email && <small className="mono" dir="ltr">{u.email}</small>}</span></span>,
            <span key="r">{u.roles.map((r) => <Chip key={r.role.key} tone={r.primary ? "info" : ""}>{serverText(r.role.label)}</Chip>)}{u._count.overrides > 0 && <Chip tone="warn">{t("overrides", { count: u._count.overrides })}</Chip>}</span>,
            ...(fields.shows("department") ? [u.employee?.department ? serverText(u.employee.department) : "—"] : []),
            <span key="s"><Chip tone={tone}>{tStatus(u.status)}</Chip>{u.otpRequired && <Chip plain>OTP</Chip>}</span>,
            ...(fields.shows("lastLoginAt") ? [fmt(u.lastLoginAt)] : []),
            <span className="row" key="a">
              {edit && <button className="btn ghost sm" onClick={() => setForm(u)}>{t("edit")}</button>}
              <button className="btn ghost sm" onClick={() => setPerms(u)}>{t("permissions")}</button>
              {edit && <button className="btn ghost sm" onClick={() => setDash(u)}>{t("dashboard")}</button>}
              {edit && u.status === "LOCKED" && <button className="btn ghost sm" onClick={() => act(u, "unlock", t("unlocked"))}>{t("unlock")}</button>}
              {edit && u.status === "INVITED" && <button className="btn ghost sm" onClick={() => act(u, "invite", t("invited", { email: u.email }))}>{t("resendInvite")}</button>}
              {edit && canSendReset(u.status) && <button className="btn ghost sm" onClick={() => act(u, "reset", t("resetSent", { email: u.email }))}>{t("resetPassword")}</button>}
              {stop && (u.status === "DISABLED" || u.endDate) && <button className="btn ghost sm" onClick={() => setHandover(u)}>{t("handover")}</button>}
              {u.id !== me?.id && (u.status === "DISABLED"
                ? edit && <button className="btn ghost sm" onClick={() => act(u, "enable", t("enabled"))}>{t("enable")}</button>
                : stop && <button className="btn danger sm" onClick={async () => (await ask({ verb: "disable", text: t("confirmDisable", { name: u.employee?.name ?? "" }) })) && act(u, "disable", t("disabled"))}>{t("disable")}</button>)}
            </span>,
          ];
        })} />
      {pages > 1 && <div className="row end"><button className="btn ghost sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>{t("prev")}</button><span className="hint">{page} / {pages}</span><button className="btn ghost sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>{t("next")}</button></div>}
      {form && <UserForm user={form === "new" ? null : form} onClose={() => setForm(null)} onSaved={async () => { setForm(null); await refresh(); }} />}
      {handover && <Handover user={handover} onClose={() => setHandover(null)} />}
      {dash && <UserDashboard user={dash} onClose={() => setDash(null)} onSaved={async () => { setDash(null); await refresh(); }} />}
      {perms && <UserPermissions user={perms} onClose={() => { setPerms(null); refresh(); }} />}
      </section>
    </>
  );
}

function UserForm({ user, onClose, onSaved }: { user: UserRow | null; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations("access.userForm");
  const run = useAction();
  const toast = useToast();
  const { me, can } = useMe();
  const roles = useQuery({ queryKey: ["roles"], queryFn: () => api.get<RoleRow[]>("/access/roles") });
  const tls = useQuery({ queryKey: ["users", "tl"], queryFn: () => api.get<Paged<UserRow>>("/access/users?role=tl&pageSize=50") });
  const everyone = useQuery({ queryKey: ["users", "all"], queryFn: () => api.get<Paged<UserRow>>("/access/users?pageSize=100") });
  const primary = user?.roles.find((r) => r.primary)?.role.key ?? user?.roles[0]?.role.key ?? "sales";
  const extra = new Set(user?.roles.filter((r) => r.role.key !== primary).map((r) => r.role.key));
  const isAdmin = me?.roles.includes("admin");
  const fields = useFields("access");
  /** M-09: a hidden input is gone, a read-only one locked (left out of the save: the API keeps it). A new account always takes its required fields. */
  const only = (key: string, node: ReactNode, required = false) =>
    !user && required ? node : !fields.shows(key) ? null : fields.edits(key) ? node : <fieldset key={key} className="field-lock" disabled>{node}</fieldset>;
  const had = (k: string) => k === primary || extra.has(k);
  // M-09 4.1: a role with more over permissions than mine isn't mine to give (the API refuses it too): HR doesn't see the Office Manager's
  const choosable = (roles.data ?? []).filter((r) => had(r.key) || ((r.key !== "admin" || isAdmin) && (r.permissions.access ?? []).every((a) => can("access", a))));

  async function submit(f: FormData) {
    const role = String(f.get("role"));
    const body = {
      name: f.get("name"), email: f.get("email") ?? undefined, phone: f.get("phone") || undefined, department: f.get("department") ?? undefined, role,
      // C1: a TL / manager the form doesn't carry (hidden or read-only) is left out, so the API keeps it
      extraRoles: f.getAll("extra").map(String).filter((k) => k !== role),
      teamLeaderId: f.has("tl") ? f.get("tl") || null : undefined, managerId: f.has("manager") ? f.get("manager") || null : undefined,
      endDate: f.get("endDate") || null, otpRequired: f.get("otp") === "on",
    };
    if (user) return run(async () => { await api.put(`/access/users/${user.id}`, body); onSaved(); }, t("saved"));
    // client 17/12: with the company's default password on the server the account works at once on it (ACTIVE);
    // without it, the activation email as before (INVITED)
    await run(async () => {
      const made = await api.post<{ status: string }>("/access/users", body);
      onSaved();
      toast(made.status === "ACTIVE" ? t("createdDefault", { email: String(body.email) }) : t("created", { email: String(body.email) }));
    });
  }
  // C1: the selects below are uncontrolled, so their defaultValue only takes when the options are already there
  if ([roles, tls, everyone].some((q) => q.isPending)) return <Modal title={user ? t("editTitle", { name: user.employee?.name ?? "" }) : t("newTitle")} onClose={onClose}><p className="hint">{t("loading")}</p></Modal>;
  /** The saved TL / manager stays chosen even when the list (first 50 / 100) doesn't have them. */
  const keep = (id: string | null | undefined, listed: UserRow[]) => id && !listed.some((x) => x.employee?.id === id)
    ? <option value={id}>{everyone.data?.items.find((x) => x.employee?.id === id)?.employee?.name ?? t("currentChoice")}</option> : null;
  return (
    <Modal title={user ? t("editTitle", { name: user.employee?.name ?? "" }) : t("newTitle")} onClose={onClose}>
      <form className="grid" onSubmit={onFormSubmit(submit)}>
        <Field label={t("name")} req><input name="name" required minLength={2} defaultValue={user?.employee?.name ?? ""} /></Field>
        {only("email", <Field label={t("email")} req><input name="email" type="email" required defaultValue={user?.email ?? ""} /></Field>, true)}
        {only("phone", <Field label={t("phone")}><input name="phone" inputMode="tel" defaultValue={user?.phone ?? ""} /></Field>)}
        {only("department", <Field label={t("department")} req><input name="department" required defaultValue={user?.employee?.department ?? ""} /></Field>, true)}
        <Field label={t("primaryRole")} req><select name="role" defaultValue={primary}>{choosable.map((r) => <option key={r.key} value={r.key}>{serverText(r.label)}</option>)}</select></Field>
        {only("teamLeader", <Field label={t("teamLeader")}><select name="tl" defaultValue={user?.employee?.teamLeaderId ?? ""}><option value="">—</option>{keep(user?.employee?.teamLeaderId, tls.data?.items ?? [])}{tls.data?.items.filter((x) => x.employee).map((x) => <option key={x.id} value={x.employee!.id}>{x.employee!.name}</option>)}</select></Field>)}
        {only("manager", <Field label={t("manager")}><select name="manager" defaultValue={user?.employee?.managerId ?? ""}><option value="">{t("managerNone")}</option>{keep(user?.employee?.managerId, everyone.data?.items ?? [])}{everyone.data?.items.filter((x) => x.employee && x.id !== user?.id).map((x) => <option key={x.id} value={x.employee!.id}>{x.employee!.name}</option>)}</select></Field>)}
        <fieldset className="field wide" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend><span>{t("extraRoles")}</span></legend>
          <div className="chips-edit">{choosable.map((r) => <label key={r.key} className="tog"><input type="checkbox" name="extra" value={r.key} defaultChecked={extra.has(r.key)} />{serverText(r.label)}</label>)}</div>
        </fieldset>
        {only("endDate", <Field label={t("endDate")}><DateInput name="endDate" defaultValue={user?.endDate?.slice(0, 10) ?? ""} /></Field>)}
        {only("otpRequired", <label className="tog"><input type="checkbox" name="otp" defaultChecked={user?.otpRequired ?? false} />{t("otp")}</label>)}
        <div className="row end wide">
          {!user && <span className="hint spacer">{t("newHint")}</span>}
          <button type="button" className="btn ghost" onClick={onClose}>{t("cancel")}</button>
          <button className="btn">{user ? t("save") : t("create")}</button>
        </div>
      </form>
    </Modal>
  );
}

/**
 * client 2/12 «الداشبوردس دي ممكن تبقى كبرميشن»: which dashboard the person opens on. «الافتراضي» = his role's (a Team
 * Leader gets his team's); the owners' and the Office Manager's pages need the whole company's reports (the API decides).
 */
function UserDashboard({ user, onClose, onSaved }: { user: UserRow; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations("access.dashboard");
  const run = useAction();
  const submit = (f: FormData) => run(async () => { await api.put(`/access/users/${user.id}/dashboard`, { dashboard: f.get("dashboard") || null }); onSaved(); }, t("saved"));
  return (
    <Modal title={t("title", { name: user.employee?.name ?? user.email })} onClose={onClose}>
      <form className="grid" onSubmit={onFormSubmit(submit)}>
        <Field label={t("label")} wide>
          <select name="dashboard" defaultValue={user.dashboard ?? ""}>
            <option value="">{t("default")}</option>
            {DASHBOARD_LAYOUTS.map((k) => <option key={k} value={k}>{t(`names.${k}`)}</option>)}
          </select>
        </Field>
        <div className="row end wide">
          <span className="hint spacer">{t("hint")}</span>
          <button type="button" className="btn ghost" onClick={onClose}>{t("cancel")}</button>
          <button className="btn" disabled={run.busy}>{t("save")}</button>
        </div>
      </form>
    </Modal>
  );
}

/** M-09 2.2 · 7.1: the leaver's open leads and tasks go to someone, once their direct manager approves. */
function Handover({ user, onClose }: { user: UserRow; onClose: () => void }) {
  const t = useTranslations("access.handover");
  const run = useAction();
  // shortcut: the first 100 working accounts (as the form's «المدير المباشر»), a search box once there are more
  const active = useQuery({ queryKey: ["users", "active"], queryFn: () => api.get<Paged<UserRow>>("/access/users?status=ACTIVE&pageSize=100") });
  const submit = (f: FormData) => run(async () => { await api.post(`/access/users/${user.id}/handover`, { to: f.get("to") }); onClose(); }, t("sent"));
  return (
    <Modal title={t("title", { name: user.employee?.name ?? user.email })} onClose={onClose}>
      <form className="grid" onSubmit={onFormSubmit(submit)}>
        <Field label={t("to")} req><select name="to" required defaultValue=""><option value="" disabled>{t("choose")}</option>{active.data?.items.filter((x) => x.employee && x.id !== user.id).map((x) => <option key={x.id} value={x.id}>{x.employee!.name}</option>)}</select></Field>
        <div className="row end wide">
          <span className="hint spacer">{t("hint")}</span>
          <button type="button" className="btn ghost" onClick={onClose}>{t("cancel")}</button>
          <button className="btn">{t("submit")}</button>
        </div>
      </form>
    </Modal>
  );
}

interface PermView { roles: { key: string; label: string }[]; fromRoles: MatrixValue; overrides: MatrixValue; effective: MatrixValue; editable: boolean }

/** Who may tick here is the API's answer (`editable`): «edit» → anyone, the Operations Head → his team (M-09 2.2). */
function UserPermissions({ user, onClose }: { user: UserRow; onClose: () => void }) {
  const t = useTranslations("access.userPerms");
  const qc = useQueryClient();
  const run = useAction();
  const key = ["user-perms", user.id];
  const p = useQuery({ queryKey: key, queryFn: () => api.get<PermView>(`/access/users/${user.id}/permissions`) });
  const save = (changes: MatrixValue | Record<string, null>) => run(async () => {
    qc.setQueryData(key, await api.patch<PermView>(`/access/users/${user.id}/permissions`, changes));
    await qc.invalidateQueries({ queryKey: ["me"] });
  }, t("saved"));
  const overridden = Object.keys(p.data?.overrides ?? {}) as ModuleKey[];
  return (
    <Modal title={t("title", { name: user.employee?.name ?? user.email })} onClose={onClose}>
      {!p.data ? <p className="hint">{t("loading")}</p> : <>
        <p className="hint">{t("roles")} {p.data.roles.map((r) => <Chip key={r.key} tone="info">{serverText(r.label)}</Chip>)} · {t("legend")}</p>
        <Matrix value={p.data.effective} base={p.data.fromRoles} editable={p.data.editable} onChange={save} />
        {overridden.length > 0 && <Note kind="warn">{t("overrides", { count: overridden.length })}</Note>}
        <div className="row end">
          {overridden.length > 0 && p.data.editable && <button className="btn ghost" onClick={() => save(Object.fromEntries(overridden.map((m) => [m, null])))}>{t("reset")}</button>}
          <button className="btn" onClick={onClose}>{t("ok")}</button>
        </div>
      </>}
    </Modal>
  );
}
