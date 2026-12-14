"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { CompanyFileView, CompanyFilesView, StoredFile } from "@places/contracts";
import { api } from "@/lib/api";
import { serverText } from "@/lib/server-text";
import { day } from "@/lib/format";
import { Card, Chip, Empty, Field, Icon, Modal, Note, Table, useAction, useConfirm } from "@/components/ui";
import { FileUpload } from "@/components/file-upload";
import { MultiPick } from "@/features/leads/multi-pick";

const KEY = ["company-files"];

/** a tab opened at once (a popup blocker lets it through), then pointed at the file once its link is back */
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

type Audience = { title: string; everyone: boolean; roles: string; userIds: string };
const fromFile = (f: CompanyFileView): Audience => ({ title: f.title, everyone: f.everyone, roles: f.roles.join(","), userIds: f.userIds.join(",") });
const body = (a: Audience) => ({ title: a.title, everyone: a.everyone, roles: a.roles ? a.roles.split(",") : [], userIds: a.userIds ? a.userIds.split(",") : [] });

/**
 * client 14/12 «ملفات الشركة»: the Company Profile, the Market Survey, the Seller / Buyer agreements… Manar and Rahma
 * upload them and choose who sees each one; everyone else sees the ones meant for them and opens them in the browser.
 */
export function CompanyFiles() {
  const t = useTranslations("papers.files");
  const q = useQuery({ queryKey: KEY, queryFn: () => api.get<CompanyFilesView>("/company-files") });
  const qc = useQueryClient();
  const run = useAction();
  const ask = useConfirm();
  const [form, setForm] = useState<CompanyFileView | "new" | null>(null);
  const d = q.data;
  if (!d) return <Empty text={t("loading")} icon="clock" />;
  const m = d.manage;
  const roleName = new Map((m?.roles ?? []).map((r) => [r.key, serverText(r.label)]));
  const personName = new Map((m?.people ?? []).map((p) => [p.id, p.name]));
  const who = (f: CompanyFileView) => f.everyone ? t("everyone") : [...f.roles.map((r) => roleName.get(r) ?? r), ...f.userIds.map((u) => personName.get(u) ?? "")].filter(Boolean).join(" · ");
  const remove = async (f: CompanyFileView) => {
    if (!(await ask({ verb: "delete", text: t("removeConfirm", { title: f.title }) }))) return;
    void run(async () => { await api.del(`/company-files/${f.id}`); await qc.invalidateQueries({ queryKey: KEY }); }, t("removed"));
  };
  return (
    <>
      {m && <div className="row"><Note>{t("note")}</Note><span className="spacer" /><button className="btn" onClick={() => setForm("new")}><Icon name="upload" />{t("upload")}</button></div>}
      {d.items.length === 0 ? <Card><Empty text={m ? t("emptyKeeper") : t("empty")} icon="folder" /></Card>
        : <Table head={[t("title"), t("file"), ...(m ? [t("who")] : []), t("added"), ""]} rows={d.items.map((f) => [
          <b key="t">{f.title}</b>,
          <button key="f" type="button" className="link-btn" title={t("open")} onClick={() => void run(() => openFile(`/company-files/${f.id}/link?open=1`))}>{f.fileName}</button>,
          ...(m ? [<span key="w" className="hint">{who(f)}</span>] : []),
          <span key="d" className="hint">{day(f.createdAt)}{f.by ? ` · ${f.by}` : ""}</span>,
          <span key="a" className="row" style={{ justifyContent: "flex-end" }}>
            <button type="button" className="btn ghost sm" onClick={() => void run(() => openFile(`/company-files/${f.id}/link?open=1`))}><Icon name="file" />{t("open")}</button>
            {m && <button type="button" className="btn ghost sm" onClick={() => setForm(f)}>{t("edit")}</button>}
            {m && <button type="button" className="icon-btn" aria-label={t("remove")} onClick={() => void remove(f)}><Icon name="x" /></button>}
          </span>,
        ])} />}
      {form && m && <FileForm file={form === "new" ? null : form} manage={m} onClose={() => setForm(null)} />}
    </>
  );
}

function FileForm({ file, manage, onClose }: { file: CompanyFileView | null; manage: NonNullable<CompanyFilesView["manage"]>; onClose: () => void }) {
  const t = useTranslations("papers.files");
  const qc = useQueryClient();
  const run = useAction();
  const [a, setA] = useState<Audience>(file ? fromFile(file) : { title: "", everyone: false, roles: "", userIds: "" });
  const [up, setUp] = useState<StoredFile | null>(null);
  const roles = manage.roles.map((r) => ({ id: r.key, name: serverText(r.label) }));
  const people = manage.people.map((p) => ({ id: p.id, name: p.role ? `${p.name} · ${serverText(p.role)}` : p.name }));
  const save = () => void run(async () => {
    if (file) await api.put(`/company-files/${file.id}`, body(a));
    else await api.post("/company-files", { ...body(a), fileId: up?.id ?? "" });
    await qc.invalidateQueries({ queryKey: KEY });
    onClose();
  }, file ? t("saved") : t("uploaded"));
  return (
    <Modal title={file ? t("editTitle", { title: file.title }) : t("upload")} onClose={onClose}>
      <div className="grid">
        <Field label={t("title")} wide><input value={a.title} onChange={(e) => setA({ ...a, title: e.target.value })} placeholder={t("titleHint")} /></Field>
        {!file && <Field label={t("file")} wide>
          {up ? <span className="row"><Chip tone="ok">{up.name}</Chip><button type="button" className="btn ghost sm" onClick={() => setUp(null)}>{t("change")}</button></span>
            : <FileUpload kind="pdf" sheets label={t("pick")} onUploaded={(f) => { setUp(f); if (!a.title) setA((x) => ({ ...x, title: f.name.replace(/\.[^.]+$/, "") })); }} />}
        </Field>}
        <div className="field wide"><span>{t("who")}</span>
          <label className="tog"><input type="checkbox" checked={a.everyone} onChange={(e) => setA({ ...a, everyone: e.target.checked })} /><span>{t("everyone")}</span></label>
        </div>
        {!a.everyone && <>
          <Field label={t("roles")}><MultiPick label={t("roles")} all={t("pickRoles")} picked={a.roles} options={roles} onChange={(v) => setA({ ...a, roles: v })} /></Field>
          <Field label={t("people")}><MultiPick label={t("people")} all={t("pickPeople")} picked={a.userIds} options={people} onChange={(v) => setA({ ...a, userIds: v })} /></Field>
        </>}
      </div>
      <div className="row end">
        <button type="button" className="btn ghost" onClick={onClose}>{t("cancel")}</button>
        <button type="button" className="btn" disabled={!file && !up} onClick={save}><Icon name="check" />{file ? t("save") : t("uploadSave")}</button>
      </div>
    </Modal>
  );
}

/**
 * client 14/12 «جنب الـ Company Profile … الماركت سيرفي والأجريمنت والبيزنس أجندا والبروبوزل»: the company's files on the
 * home page, beside the Company Profile — each opens or saves in one click; Manar and Rahma upload a new one from here.
 */
export function CompanyFilesHome() {
  const t = useTranslations("papers.files");
  const q = useQuery({ queryKey: KEY, queryFn: () => api.get<CompanyFilesView>("/company-files") });
  const run = useAction();
  const [adding, setAdding] = useState(false);
  const d = q.data;
  if (!d || (!d.items.length && !d.manage)) return null;
  return (
    <Card title={t("homeTitle")} icon="folder" sub={t("homeSub")} extra={d.manage ? <button className="btn ghost sm" onClick={() => setAdding(true)}><Icon name="upload" />{t("upload")}</button> : undefined}>
      {!d.items.length ? <Empty text={t("emptyKeeper")} icon="folder" />
        : <div className="timeline" style={{ maxHeight: 320, overflowY: "auto" }}>{d.items.map((f) => (
          <div key={f.id} className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
            <b>{f.title}</b>
            <span className="row">
              <button type="button" className="btn ghost sm" onClick={() => void run(() => openFile(`/company-files/${f.id}/link?open=1`))}><Icon name="file" />{t("open")}</button>
              <button type="button" className="btn sm" onClick={() => void run(async () => { const { url } = await api.get<{ url: string }>(`/company-files/${f.id}/link`); window.location.href = url; })}><Icon name="download" />{t("saveFile")}</button>
            </span>
          </div>
        ))}</div>}
      {adding && d.manage && <FileForm file={null} manage={d.manage} onClose={() => setAdding(false)} />}
    </Card>
  );
}
