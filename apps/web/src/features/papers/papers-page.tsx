"use client";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { type PaperLink, type PaperOptions, type PaperRow, type StoredFile, type TemplateCard, type TemplateView, requestPlan } from "@places/contracts";
import { DOC_FIELD_KINDS, type Action, type DocFieldKind, toDecimal } from "@places/domain";
import { api } from "@/lib/api";
import { serverText } from "@/lib/server-text";
import { day, moneyIn } from "@/lib/format";
import { useMe } from "@/lib/me";
import { Card, Chip, DateInput, Empty, Field, Icon, Modal, Note, Table, Tabs, onFormSubmit, useAction, useConfirm, useToast, MoneyInput } from "@/components/ui";
import { FileUpload } from "@/components/file-upload";
import { MultiPick } from "@/features/leads/multi-pick";
import { CompanyFiles } from "./company-files";
import { ContractForm, Preview } from "@/features/contracts/contract-form";

type Tab = "files" | "request" | "mine" | "assigned" | "approvals" | "types";
const TABS: readonly Tab[] = ["files", "request", "mine", "assigned", "approvals", "types"];
const KEY = ["papers"] as const;
/** Client 16/12 (Nancy): each tab but «ملفات الشركة» (everyone's) is also a part of its own, on top of its action; the API checks both. */
type PartTab = Exclude<Tab, "files">;
const TAB_PART: Record<PartTab, string> = { request: "tabRequest", mine: "tabMine", assigned: "tabToPrepare", approvals: "tabToApprove", types: "tabTypes" };
const TAB_ACTION: Record<PartTab, Action> = { request: "create", mine: "view", assigned: "edit", approvals: "approve", types: "import" };
const TONE = { pending: "warn", preparing: "info", approved: "ok", ready: "ok", rejected: "bad" } as const;

/** A checkbox with its words beside it (the house «tog», as the inventory's filters). */
const Check = ({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) => (
  <label className="tog"><input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} /><span>{label}</span></label>
);

/** Opens a short download link from the API (the request's file, a box's file, the type's Word file). */
async function open(path: string) {
  const { url } = await api.get<{ url: string }>(path);
  window.location.href = url;
}
const openFile = open; // where a component's own «open» state hides it

/**
 * «المستندات» (client 25 Nov · Nancy 2/12: the one place for every document request). «طلب مستند» (requesters),
 * «مستنداتي» (my requests), «مطلوب مني» (what I prepare), «مستنية موافقتي» (approvers), «أنواع المستندات» (managers):
 * each tab only with its grant in the M-09 matrix («papers»: create · view · edit · approve · import).
 */
export function PapersPage() {
  const t = useTranslations("papers");
  const { can, part } = useMe();
  const opens = (k: PartTab) => can("papers", TAB_ACTION[k]) && part("papers", TAB_PART[k]);
  const [tab, setTab] = useState<Tab | null>(null);
  const [adding, setAdding] = useState(false);
  const linked = useSearchParams().get("tab");
  const router = useRouter();
  const assigned = useQuery({ queryKey: [...KEY, "assigned"], queryFn: () => api.get<PaperRow[]>("/papers/assigned"), enabled: opens("assigned") });
  const approvals = useQuery({ queryKey: [...KEY, "approvals"], queryFn: () => api.get<PaperRow[]>("/papers/approvals"), enabled: opens("approvals") });
  const toPrepare = assigned.data?.filter((d) => d.canPrepare).length ?? 0;
  const waiting = approvals.data?.filter((d) => d.status === "pending").length ?? 0;
  // a notification opens «/papers?tab=…», also when the page is already open (it stays mounted); the param is dropped
  // once read, so the same link works again
  useEffect(() => {
    if (!TABS.includes(linked as Tab)) return;
    setTab(linked as Tab);
    router.replace("/papers", { scroll: false });
  }, [linked, router]);
  const items: [Tab, string, number?][] = [
    ["files", t("tabs.files")], // client 14/12 «ملفات الشركة»: everyone signed in, each file says who sees it
    ...(opens("request") ? [["request", t("tabs.request")] as [Tab, string]] : []),
    ...(opens("mine") ? [["mine", t("tabs.mine")] as [Tab, string]] : []),
    ...(opens("assigned") ? [["assigned", t("tabs.assigned"), toPrepare || undefined] as [Tab, string, number?]] : []),
    ...(opens("approvals") ? [["approvals", t("tabs.approvals"), waiting || undefined] as [Tab, string, number?]] : []),
    ...(opens("types") ? [["types", t("tabs.types")] as [Tab, string]] : []),
  ];
  const current = items.some(([k]) => k === tab) ? tab! : items[0]?.[0];
  if (!current) return <Empty text={t("loading")} icon="clock" />;
  return (
    <>
      <div className="row"><Tabs<Tab> items={items} value={current} onChange={setTab} /></div>
      {current === "files" && <CompanyFiles />}
      {current === "request" && <Request onSent={() => setTab("mine")} onNewType={opens("types") ? () => { setTab("types"); setAdding(true); } : undefined} />}
      {current === "mine" && <Mine requests={opens("request")} />}
      {current === "assigned" && <Assigned rows={assigned.data} />}
      {current === "approvals" && <Approvals rows={approvals.data ?? []} />}
      {current === "types" && <Types adding={adding} setAdding={setAdding} />}
    </>
  );
}

function Request({ onSent, onNewType }: { onSent: () => void; onNewType?: (() => void) | undefined }) {
  const t = useTranslations("papers");
  const q = useQuery({ queryKey: [...KEY, "cards"], queryFn: () => api.get<TemplateCard[]>("/papers/templates") });
  const [open, setOpen] = useState<TemplateCard | null>(null);
  const run = useAction();
  if (!q.data) return <Empty text={t("loading")} icon="clock" />;
  // a manager's first visit: what the page is for, and where types come from
  if (!q.data.length) return (
    <Card>
      <Empty text={onNewType ? t("request.firstTime") : t("request.none")} icon="folder" />
      {onNewType && <div className="row" style={{ justifyContent: "center" }}><button className="btn" onClick={onNewType}><Icon name="plus" />{t("types.new")}</button></div>}
    </Card>
  );
  return (
    <>
      <div className="paper-cards">
        {q.data.map((c) => (
          <div key={c.id} className="paper-card-wrap">
            <button type="button" className="paper-card" onClick={() => setOpen(c)}>
              <Icon name={c.kind === "custom" ? "file" : "handshake"} /><b>{serverText(c.name)}</b>
              <small className="hint">
                {c.kind === "custom" ? t("request.fields", { count: c.fields.length }) : t("request.contract")}
                {c.mode === "approve" && ` · ${t("request.needsApproval")}`}{c.prepared && ` · ${t("request.prepared")}`}
              </small>
            </button>
            {/* Nancy 14/12: the Word draft as she uploaded it, straight away — no request */}
            {c.kind === "custom" && c.word && <button type="button" className="btn ghost sm paper-draft" disabled={run.busy} onClick={() => void run(() => openFile(`/papers/templates/${c.id}/draft`))}><Icon name="download" />{t("request.draft")}</button>}
          </div>
        ))}
      </div>
      {open && open.kind !== "custom" && <ContractForm doc={{ templateId: open.id, kind: open.kind, name: open.name }} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); onSent(); }} />}
      {open && open.kind === "custom" && <Fill card={open} onClose={() => setOpen(null)} onSent={onSent} />}
    </>
  );
}

/** One box of a request, by its kind. */
function Input({ f, value, onChange }: { f: TemplateCard["fields"][number]; value: string; onChange: (v: string) => void }) {
  const t = useTranslations("papers.fill");
  const [file, setFile] = useState<string>("");
  const on = (e: { target: { value: string } }) => onChange(e.target.value);
  switch (f.kind) {
    case "number": return <input type="number" step="any" inputMode="decimal" value={value} onChange={on} required={f.required} />;
    case "money": return <MoneyInput value={value} onChange={onChange} required={f.required} />;
    case "date": return <DateInput value={value} onChange={on} required={f.required} />;
    case "choice": return (
      <select value={value} onChange={on} required={f.required}>
        <option value="">{t("pick")}</option>
        {f.options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    );
    case "file": return value ? (
      <span className="chip"><Icon name="file" /> {file} <button type="button" className="btn ghost sm" aria-label={t("removeFile")} onClick={() => onChange("")}><Icon name="x" /></button></span>
    ) : (
      <div className="row">
        <FileUpload kind="pdf" onUploaded={(x: StoredFile) => { setFile(x.name); onChange(x.id); }} />
        <FileUpload kind="image" onUploaded={(x: StoredFile) => { setFile(x.name); onChange(x.id); }} />
      </div>
    );
    default: return <input value={value} onChange={on} maxLength={2000} required={f.required} />;
  }
}

/** The optional link (client 2/12): one of my leads or clients, searched in my own scope. */
function LinkPicker({ value, onChange }: { value: PaperLink | null; onChange: (l: PaperLink | null) => void }) {
  const t = useTranslations("papers.fill");
  const [q, setQ] = useState("");
  const found = useQuery({ queryKey: [...KEY, "links", q], queryFn: () => api.get<PaperLink[]>(`/papers/links?q=${encodeURIComponent(q)}`), enabled: q.trim().length >= 2 && !value });
  if (value) return <span className="chip"><Icon name={value.kind === "lead" ? "users" : "id"} /> {value.label} <button type="button" className="btn ghost sm" aria-label={t("unlink")} onClick={() => onChange(null)}><Icon name="x" /></button></span>;
  return (
    <div className="grid" style={{ gap: 6 }}>
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("linkPh")} aria-label={t("link")} />
      {q.trim().length >= 2 && found.data && (found.data.length ? (
        <div className="row wrap">{found.data.map((l) => (
          <button key={`${l.kind}-${l.id}`} type="button" className="btn ghost sm" onClick={() => onChange(l)}>
            <Icon name={l.kind === "lead" ? "users" : "id"} />{l.label}{l.sub && <small className="hint"> · {l.sub}</small>}
          </button>
        ))}</div>
      ) : <small className="hint">{t("noLinks")}</small>)}
    </div>
  );
}

function Fill({ card, values = {}, onClose, onSent }: { card: TemplateCard; values?: Record<string, string>; onClose: () => void; onSent: () => void }) {
  const t = useTranslations("papers");
  const qc = useQueryClient();
  const run = useAction();
  const [busy, setBusy] = useState(false);
  const [vals, setVals] = useState<Record<string, string>>(values);
  const [link, setLink] = useState<PaperLink | null>(null);
  const sentWord = card.mode === "approve" ? t("fill.sent") : card.prepared ? t("fill.toPrepare") : t("fill.ready");
  return (
    <Modal title={serverText(card.name)} onClose={onClose}>
      <form className="grid" onSubmit={onFormSubmit(() => {
        setBusy(true);
        void run(async () => {
          try {
            const body = { templateId: card.id, values: vals, ...(link ? { [link.kind === "lead" ? "leadId" : "clientId"]: link.id } : {}) };
            const row = await api.post<PaperRow>("/papers", body);
            await qc.invalidateQueries({ queryKey: KEY });
            onClose(); onSent();
            if (row.canDownload) await open(`/papers/${row.id}/file`);
          } finally { setBusy(false); }
        }, sentWord);
      })}>
        {card.mode === "approve" && <div className="wide"><Note>{t("fill.approveNote")}</Note></div>}
        {card.mode !== "approve" && card.prepared && <div className="wide"><Note>{t("fill.prepareNote")}</Note></div>}
        {card.fields.map((f) => (
          <Field key={f.id} label={serverText(f.label)} req={f.required} wide={f.kind === "text" || f.kind === "file"}>
            <Input f={f} value={vals[String(f.id)] ?? ""} onChange={(v) => setVals({ ...vals, [String(f.id)]: v })} />
          </Field>
        ))}
        {!card.fields.length && <p className="hint wide">{t("fill.noFields")}</p>}
        <Field label={t("fill.link")} wide><LinkPicker value={link} onChange={setLink} /><span className="hint">{t("fill.linkHint")}</span></Field>
        {card.word && !card.prepared && <p className="hint wide">{t("fill.emptyHint")}</p>}
        <div className="row end wide">
          <button type="button" className="btn ghost" onClick={onClose}>{t("cancel")}</button>
          <button className="btn" disabled={busy}><Icon name={card.mode === "approve" || card.prepared ? "send" : "download"} />{card.mode === "approve" ? t("fill.send") : card.prepared ? t("fill.request") : t("fill.make")}</button>
        </div>
      </form>
    </Modal>
  );
}

function Status({ d }: { d: PaperRow }) {
  const t = useTranslations("papers.status");
  const by = d.status === "ready" && d.preparedBy ? d.preparedBy : d.decidedBy;
  return (
    <span>
      <Chip tone={TONE[d.status]}>{t(d.status)}</Chip>
      {by && <small className="hint"> {t("by", { name: by })}</small>}
      {d.note && <small className="hint"> · {d.note}</small>}
    </span>
  );
}

/** What the request says: its boxes (a file box opens its file), a contract's kind and value, the link. */
function What({ d }: { d: PaperRow }) {
  const t = useTranslations("papers");
  const run = useAction();
  const c = d.contract;
  const made = c ? requestPlan(c.terms) : null;
  const value = made && "plan" in made ? made.plan.filter((l) => l.kind !== "deposit").reduce((s, l) => s + l.amount, 0) : null;
  return (
    <small className="hint">
      {c && <>{t(`contract.${c.terms.kind}`)} · {t(`contract.lang.${c.language === "ar-en" ? "ar-en" : "ar"}`)}{value !== null && ` · ${moneyIn(toDecimal(value), c.currency)}`}{c.second?.company && ` · ${c.second.company}`}</>}
      {d.values.map((v, i) => (
        <span key={v.id}>{i > 0 && " · "}{serverText(v.label)}: {v.fileId ? <button type="button" className="link" onClick={() => void run(() => open(`/papers/${d.id}/files/${v.fileId}`))}>{v.value || t("file")}</button> : v.value}</span>
      ))}
      {d.link && <> · <Icon name={d.link.kind === "lead" ? "users" : d.link.kind === "client" ? "id" : "handshake"} /> {d.link.label}</>}
    </small>
  );
}

/** `requests`: «طلب مستند» open for him (client 16/12) — «استخدمه تاني» is a new request. */
function Mine({ requests }: { requests: boolean }) {
  const t = useTranslations("papers");
  const run = useAction();
  const q = useQuery({ queryKey: [...KEY, "mine"], queryFn: () => api.get<PaperRow[]>("/papers/mine") });
  const [again, setAgain] = useState<PaperRow | null>(null);
  const cards = useQuery({ queryKey: [...KEY, "cards"], queryFn: () => api.get<TemplateCard[]>("/papers/templates"), enabled: requests });
  if (!q.data) return <Empty text={t("loading")} icon="clock" />;
  const card = again && cards.data?.find((c) => c.id === again.template.id);
  return (
    <Card title={t("tabs.mine")} icon="folder" sub={t("mine.sub")}>
      <Table head={[t("cols.code"), t("cols.doc"), t("cols.status"), t("cols.date"), t("cols.values"), ""]} empty={t("mine.empty")}
        rows={q.data.map((d) => [
          <span key="c" className="mono">{d.code}</span>, <b key="n">{serverText(d.template.name)}</b>, <Status key="s" d={d} />, day(d.createdAt), <What key="v" d={d} />,
          <span key="a" className="row">
            {d.canDownload && <button className="btn ghost sm" onClick={() => void run(() => open(`/papers/${d.id}/file`))}><Icon name="download" />{t("download")}</button>}
            {d.template.kind === "custom" && cards.data?.some((c) => c.id === d.template.id) && <button className="btn ghost sm" onClick={() => setAgain(d)}><Icon name="undo" />{t("mine.again")}</button>}
          </span>,
        ])} />
      {again && card && <Fill card={card} values={valuesOf(card, again)} onClose={() => setAgain(null)} onSent={() => setAgain(null)} />}
    </Card>
  );
}

/**
 * «استخدمه تاني»: the old values back in the form, box by box — by id (two boxes may share a label, «التاريخ»), by
 * label only if the request came from another type. A file isn't reused.
 */
const valuesOf = (card: TemplateCard, d: PaperRow) =>
  Object.fromEntries(card.fields.flatMap((f) => {
    const v = d.template.id === card.id ? d.values.find((x) => x.id === f.id) : d.values.find((x) => x.label === f.label);
    return v && !v.fileId ? [[String(f.id), v.value]] : [];
  }));

/** «مطلوب مني»: what waits for me to prepare — read it (the filled Word draft), upload the PDF, or refuse it. */
function Assigned({ rows }: { rows: PaperRow[] | undefined }) {
  const t = useTranslations("papers");
  const qc = useQueryClient();
  const run = useAction();
  const ask = useConfirm();
  const [uploading, setUploading] = useState<PaperRow | null>(null);
  const [rejecting, setRejecting] = useState<PaperRow | null>(null);
  const [reading, setReading] = useState<PaperRow | null>(null);
  const [file, setFile] = useState<StoredFile | null>(null);
  if (!rows) return <Empty text={t("loading")} icon="clock" />;
  const done = async () => { await qc.invalidateQueries({ queryKey: KEY }); setUploading(null); setRejecting(null); setFile(null); };
  return (
    <Card title={t("tabs.assigned")} icon="file" sub={t("assigned.sub")}>
      <Table head={[t("cols.code"), t("cols.doc"), t("cols.by"), t("cols.date"), t("cols.values"), t("cols.status"), ""]} empty={t("assigned.empty")}
        rows={rows.map((d) => [
          <span key="c" className="mono">{d.code}</span>, <b key="n">{serverText(d.template.name)}</b>, d.by.name, day(d.createdAt), <What key="v" d={d} />, <Status key="s" d={d} />,
          <span key="a" className="row">
            {d.contract && <button className="btn ghost sm" onClick={() => setReading(d)}><Icon name="eye" />{t("assigned.data")}</button>}
            {d.canDownload && <button className="btn ghost sm" onClick={() => void run(() => open(`/papers/${d.id}/file`))}><Icon name="download" />{t(d.canPrepare ? "assigned.draft" : "download")}</button>}
            {d.canPrepare && <>
              <button className="btn sm" onClick={() => setUploading(d)}><Icon name="upload" />{t("assigned.upload")}</button>
              <button className="btn ghost sm" onClick={() => setRejecting(d)}><Icon name="x" />{t("approvals.reject")}</button>
            </>}
          </span>,
        ])} />
      {reading?.contract && <ContractData d={reading} onClose={() => setReading(null)} />}
      {uploading && (
        <Modal title={t("assigned.uploadTitle", { code: uploading.code })} onClose={() => { setUploading(null); setFile(null); }}>
          <form className="grid" onSubmit={onFormSubmit(() => void run(async () => {
            if (!file) throw new Error(t("assigned.needFile"));
            await api.post(`/papers/${uploading.id}/prepare`, { fileId: file.id });
            await done();
          }, t("assigned.uploaded")))}>
            <div className="wide"><FileUpload kind="pdf" onUploaded={setFile} /></div>
            {uploading.contract && <div className="wide"><Note>{t(uploading.link ? "assigned.contractDeal" : "assigned.contractNoDeal")}</Note></div>}
            <div className="row end wide"><button className="btn" disabled={!file}><Icon name="check" />{t("assigned.send")}</button></div>
          </form>
        </Modal>
      )}
      {rejecting && (
        <Modal title={t("approvals.rejectTitle", { code: rejecting.code })} onClose={() => setRejecting(null)}>
          <form className="grid" onSubmit={onFormSubmit(async (f) => (await ask({ verb: "reject", what: rejecting.code })) && void run(async () => {
            await api.post(`/papers/${rejecting.id}/reject`, { note: String(f.get("note") ?? "").trim() });
            await done();
          }, t("approvals.rejected")))}>
            <Field label={t("approvals.why")} req wide><textarea name="note" required minLength={2} maxLength={500} rows={3} /></Field>
            <div className="row end wide"><button className="btn"><Icon name="x" />{t("approvals.reject")}</button></div>
          </form>
        </Modal>
      )}
    </Card>
  );
}

/** A contract request's data as asked (#640's form), with the table it makes, for whoever writes the contract. */
function ContractData({ d, onClose }: { d: PaperRow; onClose: () => void }) {
  const t = useTranslations("papers");
  const tc = useTranslations("contracts");
  const run = useAction();
  const c = d.contract!;
  const made = requestPlan(c.terms);
  const party = (p: typeof c.first) => [p?.company, p?.representative, p?.register, p?.nationalId, p?.email].filter(Boolean).join(" · ") || "—";
  const terms = Object.entries(c.terms).filter(([k, v]) => k !== "kind" && k !== "escalations" && v !== undefined && v !== "")
    .map(([k, v]) => `${tc.has(`${c.terms.kind}.${k}` as never) ? tc(`${c.terms.kind}.${k}` as never) : k}: ${typeof v === "boolean" ? (v ? "✓" : "✗") : String(v)}`).join(" · ");
  return (
    <Modal title={`${d.template.name} · ${d.code}`} onClose={onClose}>
      <div className="grid">
        <p className="wide">{t(`contract.lang.${c.language === "ar-en" ? "ar-en" : "ar"}`)} · {tc(`currency.${c.currency}`)}{d.link && ` · ${d.link.label}`}</p>
        <p className="wide hint">{terms}</p>
        {c.terms.kind === "rent" && c.terms.escalations.length > 0 && <p className="wide hint">{c.terms.escalations.map((e) => `${e.from}–${e.to}: ${e.percent}%`).join(" · ")}</p>}
        <p className="wide"><b>{tc("request.first")}:</b> {party(c.first)}</p>
        <p className="wide"><b>{tc("request.second")}:</b> {party(c.second)}</p>
        {(c.address || c.space) && <p className="wide">{[c.address, c.space && `${c.space} m²`].filter(Boolean).join(" · ")}</p>}
        {!!c.attachments?.length && (
          <div className="row wrap wide">{c.attachments.map((id, i) => (
            <button key={id} type="button" className="btn ghost sm" onClick={() => void run(() => open(`/papers/${d.id}/files/${id}`))}><Icon name="file" />{t("contract.attachment", { n: i + 1 })}</button>
          ))}</div>
        )}
        <div className="wide">{"problem" in made ? <Note kind="warn">{made.problem}</Note> : <Preview plan={made.plan} endsOn={made.endsOn} currency={c.currency} grace={null} />}</div>
      </div>
    </Modal>
  );
}

function Approvals({ rows }: { rows: PaperRow[] }) {
  const t = useTranslations("papers");
  const qc = useQueryClient();
  const run = useAction();
  const ask = useConfirm();
  const [rejecting, setRejecting] = useState<PaperRow | null>(null);
  const decide = async (d: PaperRow, approve: boolean, note?: string) => (await ask({ verb: approve ? "approve" : "reject", what: d.code })) && void run(async () => {
    await api.post(`/papers/${d.id}/decide`, { approve, ...(note ? { note } : {}) });
    await qc.invalidateQueries({ queryKey: KEY });
    setRejecting(null);
  }, approve ? t("approvals.approved") : t("approvals.rejected"));
  return (
    <Card title={t("tabs.approvals")} icon="check" sub={t("approvals.sub")}>
      <Table head={[t("cols.code"), t("cols.doc"), t("cols.by"), t("cols.date"), t("cols.values"), t("cols.status"), ""]} empty={t("approvals.empty")}
        rows={rows.map((d) => [
          <span key="c" className="mono">{d.code}</span>, <b key="n">{serverText(d.template.name)}</b>, d.by.name, day(d.createdAt), <What key="v" d={d} />, <Status key="s" d={d} />,
          <span key="a" className="row">
            {d.canDownload && <button className="btn ghost sm" onClick={() => void run(() => open(`/papers/${d.id}/file`))}><Icon name="download" />{t("approvals.read")}</button>}
            {d.status === "pending" && <>
              <button className="btn sm" onClick={() => decide(d, true)}><Icon name="check" />{t("approvals.approve")}</button>
              <button className="btn ghost sm" onClick={() => setRejecting(d)}><Icon name="x" />{t("approvals.reject")}</button>
            </>}
          </span>,
        ])} />
      {rejecting && (
        <Modal title={t("approvals.rejectTitle", { code: rejecting.code })} onClose={() => setRejecting(null)}>
          <form className="grid" onSubmit={onFormSubmit((f) => decide(rejecting, false, String(f.get("note") ?? "").trim()))}>
            <Field label={t("approvals.why")} req wide><textarea name="note" required maxLength={500} rows={3} /></Field>
            <div className="row end wide"><button className="btn"><Icon name="x" />{t("approvals.reject")}</button></div>
          </form>
        </Modal>
      )}
    </Card>
  );
}

/** «أنواع المستندات» (the managers): every type, «نوع مستند جديد», and each one's setup. */
function Types({ adding, setAdding }: { adding: boolean; setAdding: (v: boolean) => void }) {
  const t = useTranslations("papers");
  const qc = useQueryClient();
  const run = useAction();
  const q = useQuery({ queryKey: [...KEY, "manage"], queryFn: () => api.get<TemplateView[]>("/papers/templates/manage") });
  const [editing, setEditing] = useState<{ v: TemplateView; fresh: boolean } | null>(null);
  return (
    <Card title={t("tabs.types")} icon="folder" sub={t("types.sub")} extra={<button className="btn sm" onClick={() => setAdding(true)}><Icon name="plus" />{t("types.new")}</button>}>
      {!q.data ? <Empty text={t("loading")} icon="clock" /> : (
        <Table head={[t("cols.doc"), t("types.fieldsCol"), t("types.prepareCol"), t("types.modeCol"), t("types.issued"), t("cols.status"), ""]} empty={t("types.empty")}
          rows={q.data.map((x) => [
            <span key="n"><b>{serverText(x.name)}</b>{x.kind !== "custom" && <small className="hint"> · {t("types.builtin")}</small>}{x.file && <small className="hint"> · Word</small>}</span>,
            x.kind === "custom" ? String(x.fields.filter((f) => !f.skip).length) : "—",
            x.prepared ? <Chip key="p" tone="info">{t("types.prepared")}</Chip> : "—",
            t(`types.mode.${x.mode}`), String(x.issued),
            <Chip key="s" tone={x.active ? "ok" : ""}>{x.active ? t("types.on") : t("types.off")}</Chip>,
            <span key="a" className="row">
              <button className="btn ghost sm" onClick={() => setEditing({ v: x, fresh: false })}><Icon name="filter" />{t("types.setup")}</button>
              {x.file && <button className="btn ghost sm" onClick={() => void run(() => open(`/papers/templates/${x.id}/file`))}><Icon name="download" />{t("types.file")}</button>}
            </span>,
          ])} />
      )}
      {adding && <NewType onClose={() => setAdding(false)} onCreated={(v) => { setAdding(false); setEditing({ v, fresh: true }); void qc.invalidateQueries({ queryKey: KEY }); }} />}
      {editing && <Setup v={editing.v} fresh={editing.fresh} onClose={() => setEditing(null)} />}
    </Card>
  );
}

/** «نوع مستند جديد»: its name, and a Word file if it has one (the draft; Nancy 14/12: she writes the questions herself). */
function NewType({ onClose, onCreated }: { onClose: () => void; onCreated: (v: TemplateView) => void }) {
  const t = useTranslations("papers.types");
  const run = useAction();
  const [file, setFile] = useState<StoredFile | null>(null);
  return (
    <Modal title={t("new")} onClose={onClose}>
      <form className="grid" onSubmit={onFormSubmit((d) => void run(async () => {
        onCreated(await api.post<TemplateView>("/papers/templates", { name: String(d.get("name") ?? "").trim(), ...(file ? { fileId: file.id } : {}) }));
      }))}>
        <Field label={t("name")} req wide><input name="name" required minLength={2} maxLength={80} placeholder={t("namePh")} /></Field>
        <Field label={t("word")} wide><FileUpload kind="word" onUploaded={setFile} /><span className="hint">{t("wordHint")}</span></Field>
        {file && <div className="wide"><Note>{t("howTo")}</Note></div>}
        <div className="row end wide"><button className="btn"><Icon name="check" />{t("create")}</button></div>
      </form>
    </Modal>
  );
}

interface Box { key: number; id?: number; label: string; kind: DocFieldKind; required: boolean; options: string; skip: boolean; context?: string }

/** Everything about one type: its boxes, who requests, prepares, approves and is told, the stamp. */
function Setup({ v, fresh, onClose }: { v: TemplateView; fresh: boolean; onClose: () => void }) {
  const t = useTranslations("papers.types");
  const qc = useQueryClient();
  const run = useAction();
  const ask = useConfirm();
  const toast = useToast();
  const opts = useQuery({ queryKey: [...KEY, "options"], queryFn: () => api.get<PaperOptions>("/papers/templates/options") });
  const [boxes, setBoxes] = useState<Box[]>(v.fields.map((f, i) => ({ key: i, id: f.id, label: f.label, kind: f.kind, required: f.required, options: f.options.join("، "), skip: !!f.skip, ...(f.context !== undefined ? { context: f.context } : {}) })));
  const [s, setS] = useState({
    seeRoles: v.seeRoles, seeUserIds: v.seeUserIds.join(","), prepareRoles: v.prepareRoles, prepareUserIds: v.prepareUserIds.join(","),
    mode: v.mode, approverIds: v.approverIds.join(","), notifyIds: v.notifyIds.join(","), stamp: v.stamp, active: fresh || v.active,
  });
  const ids = (x: string) => (x ? x.split(",") : []);
  const setBox = (i: number, p: Partial<Box>) => setBoxes(boxes.map((b, j) => (j === i ? { ...b, ...p } : b)));
  const move = (i: number, by: -1 | 1) => { const next = [...boxes]; [next[i], next[i + by]] = [next[i + by]!, next[i]!]; setBoxes(next); };
  const save = (name: string) => void run(async () => {
    await api.put(`/papers/templates/${v.id}`, {
      name, fields: boxes.map((b) => ({ ...(b.id ? { id: b.id } : {}), label: b.label.trim(), kind: b.kind, required: b.required, skip: b.skip, options: b.options.split(/[,،\n]/).map((o) => o.trim()).filter(Boolean) })),
      seeRoles: s.seeRoles, seeUserIds: ids(s.seeUserIds), prepareRoles: s.prepareRoles, prepareUserIds: ids(s.prepareUserIds), mode: s.mode,
      approverIds: ids(s.approverIds), notifyIds: ids(s.notifyIds), stamp: s.stamp, active: s.active,
    });
    await qc.invalidateQueries({ queryKey: KEY });
    onClose();
  }, t("saved"));
  const archive = async () => (await ask({ verb: "archive", text: t("archiveConfirm", { name: v.name }) })) && void run(async () => { await api.del(`/papers/templates/${v.id}`); await qc.invalidateQueries({ queryKey: KEY }); onClose(); toast(t("archived")); });
  const people = opts.data?.people ?? [];
  const tu = useTranslations("ui");
  const all = opts.data?.roles.map((r) => r.key) ?? [];
  const roles = (key: "seeRoles" | "prepareRoles") => (
    <div className="row wrap">
      {/* Nancy 14/12: «اختار الكل» first */}
      {all.length > 1 && <Check label={tu("selectAll")} checked={all.every((k) => s[key].includes(k))} onChange={(on) => setS({ ...s, [key]: on ? all : [] })} />}
      {opts.data?.roles.map((r) => (
      <Check key={r.key} label={r.name} checked={s[key].includes(r.key)} onChange={(on) => setS({ ...s, [key]: on ? [...s[key], r.key] : s[key].filter((x) => x !== r.key) })} />
    ))}</div>
  );
  return (
    <Modal title={t("setupOf", { name: v.name })} onClose={onClose}>
      <form className="grid" onSubmit={onFormSubmit((d) => save(String(d.get("name") ?? "").trim()))}>
        {!v.active && <div className="wide"><Note kind="warn">{t(fresh ? "draftNew" : "draft")}</Note></div>}
        <Field label={t("name")} req wide><input name="name" required minLength={2} maxLength={80} defaultValue={v.name} /></Field>
        {v.kind === "custom" ? (
          <div className="wide paper-fields">
            <b>{t("fields")}</b>
            <p className="hint">{t(v.file ? "fieldsHintWord" : "fieldsHint")}</p>
            {boxes.map((b, i) => (
              <div key={b.key} className={`paper-field ${b.skip ? "off" : ""}`}>
                {b.context !== undefined && <small className="hint">{t("context", { n: b.id ?? 0, text: b.context })}</small>}
                <div className="row wrap">
                  <input value={b.label} disabled={b.skip} maxLength={80} required aria-label={t("fieldName", { n: i + 1 })} onChange={(e) => setBox(i, { label: e.target.value })} />
                  <select value={b.kind} disabled={b.skip} aria-label={t("kindOf", { n: i + 1 })} onChange={(e) => setBox(i, { kind: e.target.value as DocFieldKind })}>
                    {DOC_FIELD_KINDS.map((k) => <option key={k} value={k}>{t(`kind.${k}`)}</option>)}
                  </select>
                  <Check label={t("required")} checked={b.required && !b.skip} disabled={b.skip} onChange={(required) => setBox(i, { required })} />
                  {b.context !== undefined && <Check label={t("skip")} checked={b.skip} onChange={(skip) => setBox(i, { skip })} />}
                  <button type="button" className="btn ghost sm" aria-label={t("up")} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
                  <button type="button" className="btn ghost sm" aria-label={t("down")} disabled={i === boxes.length - 1} onClick={() => move(i, 1)}>↓</button>
                  <button type="button" className="btn ghost sm" aria-label={t("remove")} onClick={() => setBoxes(boxes.filter((_, j) => j !== i))}><Icon name="x" /></button>
                </div>
                {b.kind === "choice" && !b.skip && <input value={b.options} required placeholder={t("optionsPh")} aria-label={t("options")} onChange={(e) => setBox(i, { options: e.target.value })} />}
              </div>
            ))}
            <div className="row"><button type="button" className="btn ghost sm" onClick={() => setBoxes([...boxes, { key: Date.now(), label: "", kind: "text", required: false, options: "", skip: false }])}><Icon name="plus" />{t("addField")}</button></div>
          </div>
        ) : <div className="wide"><Note>{t("builtinNote")}</Note></div>}
        <div className="wide">
          <b>{t("who")}</b>
          <p className="hint">{t("whoHint")}</p>
          {roles("seeRoles")}
          <MultiPick label={t("seePeople")} all={t("seePeopleAll")} picked={s.seeUserIds} options={people} onChange={(x) => setS({ ...s, seeUserIds: x })} />
        </div>
        <div className="wide">
          <b>{t("prepare")}</b>
          <p className="hint">{t(v.file ? "prepareHintWord" : "prepareHint")}</p>
          {roles("prepareRoles")}
          <MultiPick label={t("seePeople")} all={t("seePeopleAll")} picked={s.prepareUserIds} options={people} onChange={(x) => setS({ ...s, prepareUserIds: x })} />
        </div>
        <div className="wide">
          <b>{t("modeTitle")}</b>
          <div className="seg" role="group" aria-label={t("modeTitle")}>
            {(["notify", "approve"] as const).map((m) => <button key={m} type="button" aria-pressed={s.mode === m} onClick={() => setS({ ...s, mode: m })}>{t(`mode.${m}`)}</button>)}
          </div>
          {s.mode === "approve" && <Field label={t("approvers")} req wide><MultiPick label={t("approvers")} all={t("pick")} picked={s.approverIds} options={people} onChange={(x) => setS({ ...s, approverIds: x })} /></Field>}
          <Field label={t("notify")} wide><MultiPick label={t("notify")} all={t("nobody")} picked={s.notifyIds} options={people} onChange={(x) => setS({ ...s, notifyIds: x })} /></Field>
        </div>
        <div className="wide">
          {v.file && <>
            <Check label={t("stamp")} checked={s.stamp} onChange={(stamp) => setS({ ...s, stamp })} />
            <p className="hint">{v.marks.stamp || v.marks.signature ? t("stampHas", { what: [v.marks.stamp && t("stampWord"), v.marks.signature && t("signatureWord")].filter(Boolean).join(" · ") }) : t("stampHow")}</p>
          </>}
          <Check label={t("active")} checked={s.active} onChange={(active) => setS({ ...s, active })} />
        </div>
        <div className="row end wide">
          {v.kind === "custom" && <button type="button" className="btn ghost" onClick={archive}><Icon name="x" />{t("archive")}</button>}
          <span className="spacer" />
          <button className="btn"><Icon name="check" />{t("save")}</button>
        </div>
      </form>
    </Modal>
  );
}
