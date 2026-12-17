"use client";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { SheetColumnView, SheetFileView, SheetFolderView, SheetGrid, SheetProfileView, SheetRowView } from "@places/contracts";
import { SEAT_DUE_KINDS, SEAT_PROFIT_ROLES, SEAT_PROFIT_ROLE_TYPE, SEAT_REPEATS, SEAT_STATUSES, SHEET_COLUMN_TYPES, defaultAlertDays, defaultRepeat, nextSort, sortOrder, type SortDir } from "@places/domain";
import { Card, DateInput, Empty, ExportButton, Field, Icon, Modal, Note, SortTh, Table, onFormSubmit, useAction, useConfirm } from "@/components/ui";
import { FileUpload } from "@/components/file-upload";
import { api } from "@/lib/api";
import { serverText } from "@/lib/server-text";
import { amount, day, fullDay } from "@/lib/format";
import { useMe } from "@/lib/me";
import { ProfitCard } from "./profit-card";

const GRID = ["sheets", "accounts"], FOLDERS = ["sheets", "folders"];
const download = async (path: string) => { const { url } = await api.get<{ url: string }>(path); window.location.href = url; };
/** client 14/12: a tab opened at once (a popup blocker lets it through), then pointed at the file once its link is back */
const openFile = async (path: string) => {
  const tab = window.open("", "_blank");
  try {
    const { url } = await api.get<{ url: string }>(path);
    if (tab) tab.location.href = url; else window.open(url, "_blank", "noopener");
  } catch (e) {
    tab?.close();
    throw e;
  }
};
const size = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/**
 * «Seats» (client 29/11): on its own, tied to nothing else. The accounts grid on top, the folders under it, the Company
 * Profile last — each only for whoever has its part in the matrix (the API checks every call).
 */
export function SheetsPage() {
  const t = useTranslations("sheets");
  const { me, part } = useMe();
  // client 16/12 (Nancy): each section is a part of its module (open only with the module's «view»; the API checks it too)
  const grid = part("sheets_accounts", "secGrid"), profit = part("sheets_accounts", "secProfit"), folders = part("sheets_folders", "secFolders");
  const profile = part("sheets_profile", "secProfile"), availability = part("sheets_profile", "secAvailability");
  if (me && !grid && !profit && !folders && !profile && !availability) return <Note>{t("noParts")}</Note>;
  return (
    <>
      {grid && <AccountsCard />}
      {profit && <ProfitCard />}
      {folders && <FoldersCard />}
      {profile && <ProfileCard path="profile" />}
      {availability && <ProfileCard path="availability" />}
    </>
  );
}

// ── «الحسابات»: a free grid, like Excel (client 29/11) ──

const shown = (c: SheetColumnView, v: string | undefined) => (!v ? "" : c.type === "number" ? amount(v) : c.type === "date" ? fullDay(v) : v);

function AccountsCard() {
  const t = useTranslations("sheets.accounts");
  const { part } = useMe();
  const qc = useQueryClient();
  const run = useAction();
  const saveCell = useAction({ queue: true }); // two cells edited in a row both save (never dropped while one saves)
  const ask = useConfirm();
  const q = useQuery({ queryKey: GRID, queryFn: () => api.get<SheetGrid>("/sheets/accounts") });
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<{ col: string; dir: SortDir } | null>(null);
  const [adding, setAdding] = useState(false);
  const [tools, setTools] = useState<SheetColumnView | null>(null);
  const [editing, setEditing] = useState<{ row: string; col: string } | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: GRID });
  // client 16/12 (Nancy): the buttons are parts (open only with their action; the API checks the same parts)
  const adds = part("sheets_accounts", "btnAdd"), edits = part("sheets_accounts", "btnEdit"), removes = part("sheets_accounts", "btnDelete");
  const cols = q.data?.columns ?? [];
  const needle = search.trim().toLowerCase();
  const rows = (q.data?.rows ?? []).filter((r) => !needle || cols.some((c) => shown(c, r.cells[c.id]).toLowerCase().includes(needle) || (r.cells[c.id] ?? "").includes(needle)));
  const sortCol = cols.find((c) => c.id === sort?.col);
  // raw values sort right: numbers by value, ISO dates and text in order (domain sortOrder)
  const order = sortCol && sort ? sortOrder(rows.map((r) => r.cells[sortCol.id] ?? ""), sort.dir, new Date()).map((i) => rows[i]!) : rows;
  const addRow = () => void run(async () => { await api.post("/sheets/accounts/rows"); await refresh(); }, t("added"));
  const removeRow = async (r: SheetRowView) => (await ask({ verb: "delete", text: t("confirmRow") })) && void run(async () => { await api.del(`/sheets/accounts/rows/${r.id}`); await refresh(); }, t("deleted"));
  const save = (r: SheetRowView, c: SheetColumnView, value: string) => {
    setEditing(null);
    if (value.trim() === (r.cells[c.id] ?? "")) return;
    void saveCell(async () => { await api.patch(`/sheets/accounts/rows/${r.id}`, { columnId: c.id, value }); await refresh(); });
  };
  return (
    <Card title={t("title")} icon="list" sub={t("sub")} extra={
      <div className="row">
        {adds && <button className="btn ghost sm" onClick={() => setAdding(true)}><Icon name="plus" />{t("newColumn")}</button>}
        {adds && cols.length > 0 && <button className="btn sm" onClick={addRow}><Icon name="plus" />{t("newRow")}</button>}
        {part("sheets_accounts", "btnExport") && <ExportButton module="sheets_accounts" path="/sheets/accounts/export" filename="الحسابات.xlsx" />}
      </div>}>
      {!q.data ? <Empty text={t("loading")} icon="clock" /> : !cols.length ? <Empty text={t("noColumns")} icon="list" /> : (
        <>
          <div className="row"><input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("search")} aria-label={t("search")} /></div>
          <div className="tbl-wrap">
            <table>
              <thead><tr>
                {cols.map((c) => (
                  <SortTh key={c.id} label={c.fixed ? t(`fixed.${c.fixed}`) : serverText(c.name)} dir={sort?.col === c.id ? sort.dir : null} onSort={() => setSort(nextSort(sort, c.id))} />
                ))}
                {removes && <th />}
              </tr>
              {(edits || removes) && <tr>
                {/* client 2/12: the two fixed columns can't be renamed, moved or deleted: no tools, just what they are */}
                {cols.map((c) => c.fixed ? <th key={c.id}><small className="hint">{t("fixed.hint")}</small></th> : <th key={c.id}><button className="link" onClick={() => setTools(c)} aria-label={t("columnTools", { name: serverText(c.name) })}>⋯ {t(`types.${c.type}`)}</button></th>)}
                {removes && <th />}
              </tr>}
              </thead>
              <tbody>
                {order.length ? order.map((r, i) => (
                  <tr key={r.id}>
                    {cols.map((c) => {
                      const open = editing?.row === r.id && editing.col === c.id;
                      return (
                        <td key={c.id} className={edits ? "click" : ""} onClick={edits && !open ? () => setEditing({ row: r.id, col: c.id }) : undefined}>
                          {open ? <CellInput column={c} value={r.cells[c.id] ?? ""} label={t("cell", { col: serverText(c.name), n: i + 1 })} onSave={(v) => save(r, c, v)} onCancel={() => setEditing(null)} />
                            : shown(c, r.cells[c.id]) || "—"}
                        </td>
                      );
                    })}
                    {removes && <td><button className="icon-btn" onClick={() => removeRow(r)} aria-label={t("deleteRow")} title={t("deleteRow")}>✕</button></td>}
                  </tr>
                )) : <tr><td colSpan={cols.length + 1}><Empty text={t("noRows")} /></td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
      {adding && <NewColumn onClose={() => setAdding(false)} onSaved={refresh} />}
      {tools && <ColumnTools column={tools} numbers={cols.filter((c) => c.type === "number")} first={cols[0]?.id === tools.id} last={cols.at(-1)?.id === tools.id} onClose={() => setTools(null)} onSaved={refresh} />}
    </Card>
  );
}

/** A cell being typed in: by its column's type; Enter or leaving it saves, Escape drops the change. */
function CellInput({ column, value, label, onSave, onCancel }: { column: SheetColumnView; value: string; label: string; onSave: (v: string) => void; onCancel: () => void }) {
  const p = {
    defaultValue: value, autoFocus: true, "aria-label": label,
    onBlur: (e: React.FocusEvent<HTMLInputElement>) => onSave(e.currentTarget.value),
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Enter") e.currentTarget.blur();
      if (e.key === "Escape") onCancel();
    },
  };
  if (column.type === "date") return <DateInput {...p} />;
  // the fixed «الحالة» (client 2/12): Rented or Available, or empty; picking one saves it
  if (column.type === "choice") return (
    <select defaultValue={value} autoFocus aria-label={label} onChange={(e) => onSave(e.currentTarget.value)} onBlur={onCancel}
      onKeyDown={(e) => { if (e.key === "Escape") onCancel(); }}>
      <option value="">—</option>
      {SEAT_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
    </select>
  );
  return <input {...p} {...(column.type === "number" ? { inputMode: "decimal" as const, dir: "ltr" } : {})} />;
}

function NewColumn({ onClose, onSaved }: { onClose: () => void; onSaved: () => Promise<unknown> }) {
  const t = useTranslations("sheets.accounts");
  const run = useAction();
  const add = (d: FormData) => void run(async () => {
    await api.post("/sheets/accounts/columns", { name: String(d.get("name") ?? ""), type: String(d.get("type") ?? "text") });
    await onSaved();
    onClose();
  }, t("added"));
  return (
    <Modal title={t("newColumn")} onClose={onClose}>
      <form className="grid" onSubmit={onFormSubmit(add)}>
        <Field label={t("columnName")} req><input name="name" required maxLength={60} /></Field>
        <Field label={t("columnType")} req>
          <select name="type" defaultValue="text">{SHEET_COLUMN_TYPES.map((x) => <option key={x} value={x}>{t(`types.${x}`)}</option>)}</select>
        </Field>
        <div className="row end wide"><button className="btn"><Icon name="plus" />{t("newColumn")}</button></div>
      </form>
    </Modal>
  );
}

/** Rename, move one step, or delete (after a confirm) a column. Its type stays: the cells were checked against it. */
function ColumnTools({ column, numbers, first, last, onClose, onSaved }: { column: SheetColumnView; numbers: SheetColumnView[]; first: boolean; last: boolean; onClose: () => void; onSaved: () => Promise<unknown> }) {
  const t = useTranslations("sheets.accounts");
  const { part } = useMe();
  const edits = part("sheets_accounts", "btnEdit"), removes = part("sheets_accounts", "btnDelete"); // client 16/12: parts
  const run = useAction();
  const ask = useConfirm();
  const rename = (d: FormData) => void run(async () => { await api.patch(`/sheets/accounts/columns/${column.id}`, { name: String(d.get("name") ?? "") }); await onSaved(); onClose(); }, t("saved"));
  const move = (by: -1 | 1) => void run(async () => { await api.post(`/sheets/accounts/columns/${column.id}/move`, { by }); await onSaved(); onClose(); });
  const remove = async () => (await ask({ verb: "delete", text: t("confirmColumn", { name: column.name }) })) && void run(async () => { await api.del(`/sheets/accounts/columns/${column.id}`); await onSaved(); onClose(); }, t("deleted"));
  return (
    <Modal title={t("columnTitle", { name: column.name })} onClose={onClose}>
      {edits && (
        <form className="grid" onSubmit={onFormSubmit(rename)}>
          <Field label={t("columnName")} req wide><input name="name" required maxLength={60} defaultValue={column.name} /></Field>
          <div className="row end wide">
            {/* RTL: the first column is on the right, so «يمين» is a step back */}
            {!first && <button type="button" className="btn ghost" onClick={() => move(-1)}>{t("moveRight")}</button>}
            {!last && <button type="button" className="btn ghost" onClick={() => move(1)}>{t("moveLeft")}</button>}
            <button className="btn">{t("saveName")}</button>
          </div>
        </form>
      )}
      {column.type === "date" && edits && <DueSettings column={column} numbers={numbers} onSaved={async () => { await onSaved(); onClose(); }} />}
      {edits && <RoleSetting column={column} onSaved={async () => { await onSaved(); onClose(); }} />}
      {removes && <div className="row end"><button className="btn ghost" onClick={remove}><Icon name="x" />{t("deleteColumn")}</button></div>}
    </Modal>
  );
}

/** finance 2/12 «دوره في الربحية»: which input of the profitability this column holds (only the roles of its type). */
function RoleSetting({ column, onSaved }: { column: SheetColumnView; onSaved: () => Promise<unknown> }) {
  const t = useTranslations("sheets.profit");
  const run = useAction();
  const roles = SEAT_PROFIT_ROLES.filter((r) => SEAT_PROFIT_ROLE_TYPE[r] === column.type);
  if (!roles.length) return null;
  const save = (d: FormData) => void run(async () => {
    await api.put(`/sheets/accounts/columns/${column.id}/role`, { role: String(d.get("role") ?? "") || null });
    await onSaved();
  }, t("saved"));
  return (
    <form className="row" onSubmit={onFormSubmit(save)}>
      <Field label={t("role")}>
        <select name="role" defaultValue={column.profitRole ?? ""}>
          <option value="">{t("noRole")}</option>
          {roles.map((r) => <option key={r} value={r}>{t(`roles.${r}`)}</option>)}
        </select>
      </Field>
      <button className="btn ghost">{t("save")}</button>
    </form>
  );
}

/**
 * finance, client 2/12: what a date column means on the Places dashboard and in the alerts — its kind, the number
 * column with the amount, how often it comes back, how early to alert. Empty = the kind's default.
 */
function DueSettings({ column, numbers, onSaved }: { column: SheetColumnView; numbers: SheetColumnView[]; onSaved: () => Promise<unknown> }) {
  const t = useTranslations("sheets.accounts.due");
  const run = useAction();
  const [kind, setKind] = useState(column.due?.kind ?? "");
  const save = (d: FormData) => void run(async () => {
    const k = String(d.get("kind") ?? ""), days = String(d.get("alertDays") ?? "").trim();
    const due = k ? { kind: k, amountColumnId: String(d.get("amount") ?? "") || null, repeat: String(d.get("repeat") ?? "") || null, alertDays: days ? Number(days) : null } : null;
    await api.put(`/sheets/accounts/columns/${column.id}/due`, { due });
    await onSaved();
  }, t("saved"));
  const k = kind ? (kind as (typeof SEAT_DUE_KINDS)[number]) : null;
  return (
    <form className="grid" onSubmit={onFormSubmit(save)}>
      <p className="hint wide">{t("hint")}</p>
      <Field label={t("kind")}>
        <select name="kind" value={kind} onChange={(e) => setKind(e.currentTarget.value)}>
          <option value="">{t("unset")}</option>
          {SEAT_DUE_KINDS.map((x) => <option key={x} value={x}>{t(`kinds.${x}`)}</option>)}
        </select>
      </Field>
      {k && <>
        <Field label={t("amount")}>
          <select name="amount" defaultValue={column.due?.amountColumnId ?? ""}>
            <option value="">{t("noAmount")}</option>
            {numbers.map((c) => <option key={c.id} value={c.id}>{serverText(c.name)}</option>)}
          </select>
        </Field>
        <Field label={t("repeat")}>
          <select name="repeat" defaultValue={column.due?.repeat ?? ""}>
            <option value="">{t("byDefault", { v: t(`repeats.${defaultRepeat(k)}`) })}</option>
            {SEAT_REPEATS.map((x) => <option key={x} value={x}>{t(`repeats.${x}`)}</option>)}
          </select>
        </Field>
        <Field label={t("alertDays")}>
          <input name="alertDays" type="number" min={0} max={365} inputMode="numeric" defaultValue={column.due?.alertDays ?? ""} placeholder={String(defaultAlertDays(k))} />
        </Field>
      </>}
      <div className="row end wide"><button className="btn">{t("save")}</button></div>
    </form>
  );
}

// ── «الفولدرز» ──

function FoldersCard() {
  const t = useTranslations("sheets.folders");
  const { part } = useMe();
  const qc = useQueryClient();
  const run = useAction();
  const q = useQuery({ queryKey: FOLDERS, queryFn: () => api.get<SheetFolderView[]>("/sheets/folders") });
  const [open, setOpen] = useState<SheetFolderView | null>(null);
  const [formKey, setFormKey] = useState(0);
  const folders = q.data ?? [];
  const add = (d: FormData) => void run(async () => {
    await api.post("/sheets/folders", { name: String(d.get("name") ?? "") });
    await qc.invalidateQueries({ queryKey: FOLDERS });
    setFormKey((k) => k + 1);
  }, t("created"));
  return (
    <Card title={t("title")} icon="folder" sub={t("sub")}>
      <Table head={[t("name"), t("files")]} empty={q.isPending ? t("loading") : t("none")} onRow={(i) => setOpen(folders[i] ?? null)}
        rows={folders.map((f) => [<span key="n"><Icon name="folder" /> {f.name}</span>, t("count", { n: f.files })])} />
      {part("sheets_folders", "btnAdd") && (
        <form key={formKey} className="row" onSubmit={onFormSubmit(add)}>
          <input name="name" required maxLength={80} placeholder={t("name")} aria-label={t("name")} />
          <button className="btn ghost sm"><Icon name="plus" />{t("new")}</button>
        </form>
      )}
      {open && <FolderFiles folder={folders.find((f) => f.id === open.id) ?? open} onClose={() => setOpen(null)} />}
    </Card>
  );
}

/** One folder: its files (download, delete), upload into it, rename it, delete it once it's empty. */
function FolderFiles({ folder, onClose }: { folder: SheetFolderView; onClose: () => void }) {
  const t = useTranslations("sheets.folders");
  const { part } = useMe();
  // client 16/12 (Nancy): «فولدر جديد» (and uploading into one), «تعديل الفولدر» and «المسح» are parts
  const adds = part("sheets_folders", "btnAdd"), edits = part("sheets_folders", "btnEdit"), removes = part("sheets_folders", "btnDelete");
  const qc = useQueryClient();
  const run = useAction();
  const ask = useConfirm();
  const key = [...FOLDERS, folder.id];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<SheetFileView[]>(`/sheets/folders/${folder.id}/files`) });
  const files = q.data ?? [];
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: key }), qc.invalidateQueries({ queryKey: FOLDERS, exact: true })]);
  const base = `/sheets/folders/${folder.id}`;
  const rename = (d: FormData) => void run(async () => { await api.patch(base, { name: String(d.get("name") ?? "") }); await refresh(); }, t("saved"));
  const removeFolder = async () => (await ask({ verb: "delete", text: t("confirmFolder", { name: folder.name }) })) && void run(async () => { await api.del(base); await refresh(); onClose(); }, t("deleted"));
  const removeFile = async (f: SheetFileView) => (await ask({ verb: "delete", text: t("confirmFile", { name: f.name }) })) && void run(async () => { await api.del(`${base}/files/${f.id}`); await refresh(); }, t("deleted"));
  return (
    <Modal title={folder.name} onClose={onClose}>
      <Table head={[t("file"), t("size"), t("by"), t("at"), ""]} empty={q.isPending ? t("loading") : t("empty")}
        rows={files.map((f) => [
          // client 14/12: the name opens the file in the browser, no download
          <button key="n" type="button" className="link-btn" title={t("open")} onClick={() => void run(() => openFile(`${base}/files/${f.id}?open=1`))}>{f.name}</button>,
          <span key="s" dir="ltr">{size(f.size)}</span>, f.by || "—", day(f.at),
          <div key="a" className="row">
            <button className="btn ghost sm" onClick={() => void run(() => download(`${base}/files/${f.id}`))}><Icon name="download" />{t("download")}</button>
            {removes && <button className="icon-btn" onClick={() => removeFile(f)} aria-label={t("deleteFile")} title={t("deleteFile")}>✕</button>}
          </div>])} />
      {adds && (
        // client 14/12: several files picked at once go in together
        <FileUpload kind="pdf" sheets label={t("upload")} onUploadedAll={(all) => void run(async () => { await api.post(`${base}/files`, { fileIds: all.map((f) => f.id) }); await refresh(); }, t("uploadedMany", { count: all.length }))} />
      )}
      {edits && (
        <form className="row" onSubmit={onFormSubmit(rename)}>
          <input key={folder.name} name="name" required maxLength={80} defaultValue={folder.name} aria-label={t("name")} />
          <button className="btn ghost sm">{t("rename")}</button>
        </form>
      )}
      {removes && (
        <div className="row end">
          <button className="btn ghost" disabled={files.length > 0} title={files.length ? t("emptyFirst") : undefined} onClick={removeFolder}><Icon name="x" />{t("deleteFolder")}</button>
        </div>
      )}
    </Modal>
  );
}

// ── «الكومباني بروفايل» and «Availability»: one file each; marketing puts up a new version, everyone downloads it ──

function ProfileCard({ path }: { path: "profile" | "availability" }) {
  const t = useTranslations("sheets.profile");
  const PROFILE = ["sheets", path];
  const { part } = useMe();
  const qc = useQueryClient();
  const run = useAction();
  const q = useQuery({ queryKey: PROFILE, queryFn: () => api.get<SheetProfileView>(`/sheets/${path}`) });
  const cur = q.data?.current;
  return (
    <Card title={t(`${path}.title`)} icon="file" sub={t(`${path}.sub`)}>
      {!q.data ? <Empty text={t("loading")} icon="clock" /> : (
        <div className="row">
          <span className="who"><b>{q.data.label}</b>{cur ? <small>{cur.name} · {t("updated", { day: day(cur.at), by: cur.by || "—" })}</small> : <small>{t("none")}</small>}</span>
          {cur && <button className="btn" onClick={() => void run(() => download(`/sheets/${path}/file`))}><Icon name="download" />{t("download")}</button>}
        </div>
      )}
      {q.data && q.data.previous > 0 && <p className="hint">{t("previous", { n: q.data.previous })}</p>}
      {part("sheets_profile", "btnUpload") && (
        <FileUpload kind="pdf" sheets label={t("upload")} onUploaded={(f) => void run(async () => { await api.put(`/sheets/${path}`, { fileId: f.id }); await qc.invalidateQueries({ queryKey: PROFILE }); }, t("uploaded"))} />
      )}
    </Card>
  );
}
