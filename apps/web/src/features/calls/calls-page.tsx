"use client";
import { useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { CALL_OUTCOMES, type CallOutcome, callLinesFromText } from "@places/domain";
import { activeValues, type CallLinesView, type CallRowView, type CallSheetView, type CallsPage as Page, type CallsTab } from "@places/contracts";
import { Card, Chip, Empty, Field, Icon, Modal, Note, Table, Tabs, useAction } from "@/components/ui";
import { api } from "@/lib/api";
import { ago, day, num } from "@/lib/format";
import { useMe } from "@/lib/me";
import { useSettings } from "../leads/use-leads";
import { NewLead } from "../leads/new-lead";
import { LeadDrawer } from "../leads/lead-drawer";
import { ListRequestsModal } from "../inventory/list-requests";
import { serverText } from "@/lib/server-text";

const KEY = ["calls"];
const PAGE = 50;
const TONE: Record<CallOutcome, "ok" | "warn" | "bad" | ""> = { answered: "ok", interested: "ok", no_answer: "warn", not_interested: "bad" };

/**
 * Client 2/12 «الكولز»: a salesperson's calls — the inventory team's sheets for his List requests, the ones he added
 * (once Operations approve), and the Draft leads sent to him. An action on a row (outcome and / or comment) is one call
 * that day; the count at the top is what the KPI and the Teams table read. His TL sees his team's, Operations all.
 */
export function CallsPage() {
  const t = useTranslations("calls");
  const { me, can } = useMe();
  const qc = useQueryClient();
  const params = useSearchParams();
  const [tab, setTab] = useState<CallsTab>((params.get("tab") as CallsTab | null) ?? "inventory");
  const [sheetId, setSheetId] = useState(params.get("sheet") ?? "");
  const [status, setStatus] = useState<"" | "todo" | "done">("");
  const [ownerId, setOwnerId] = useState("");
  const [page, setPage] = useState(1);
  const [acting, setActing] = useState<CallRowView | null>(null);
  const [adding, setAdding] = useState(false);
  const [asking, setAsking] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const query = new URLSearchParams({ tab, page: String(page), pageSize: String(PAGE), ...(sheetId ? { sheetId } : {}), ...(status ? { status } : {}), ...(ownerId ? { ownerId } : {}) });
  const d = useQuery({ queryKey: [...KEY, query.toString()], queryFn: () => api.get<Page>(`/calls?${query}`), placeholderData: keepPreviousData }).data;
  const refresh = () => qc.invalidateQueries({ queryKey: KEY });
  const sells = !!me?.roles.some((r) => r === "sales" || r === "tl");
  const go = (k: CallsTab) => { setTab(k); setSheetId(""); setStatus(""); setPage(1); };
  const pages = Math.max(1, Math.ceil((d?.rows?.total ?? 0) / PAGE));
  const tabs: [CallsTab, string, number?][] = [["inventory", t("tabs.inventory")], ["own", t("tabs.own")], ["drafts", "Draft leads"]];
  if (d?.canApprove) tabs.push(["approvals", t("tabs.approvals"), d.pending]);

  return (
    <>
      <Card>
        <div className="row">
          <span>{t.rich("today", { n: num(d?.today ?? 0), b: (c) => <b className="num">{c}</b> })}</span>
          <span className="hint">{t("todayHint")}</span>
          <span style={{ flex: 1 }} />
          {sells && can("tickets", "create") && <button className="btn ghost sm" onClick={() => setAsking(true)}><Icon name="send" />{t("askSheet")}</button>}
          {sells && can("calls", "edit") && <button className="btn sm" onClick={() => setAdding(true)}><Icon name="plus" />{t("add")}</button>}
        </div>
      </Card>
      <Tabs items={tabs} value={tab} onChange={go} />
      <div className="row">
        {tab !== "drafts" && tab !== "approvals" && (d?.sheets.length ?? 0) > 0 && (
          <select value={sheetId} onChange={(e) => { setSheetId(e.target.value); setPage(1); }} aria-label={t("sheet")}>
            <option value="">{t("allSheets")}</option>
            {d!.sheets.filter((s) => s.status === "approved").map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
          </select>
        )}
        {tab !== "approvals" && (
          <div className="seg" role="group" aria-label={t("status")}>
            {(["", "todo", "done"] as const).map((s) => <button key={s} aria-pressed={status === s} onClick={() => { setStatus(s); setPage(1); }}>{t(`statuses.${s || "all"}`)}</button>)}
          </div>
        )}
        {(d?.people.length ?? 0) > 0 && tab !== "approvals" && (
          <select value={ownerId} onChange={(e) => { setOwnerId(e.target.value); setSheetId(""); setPage(1); }} aria-label={t("person")}>
            <option value="">{t("everyone")}</option>
            {d!.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        )}
      </div>
      {tab !== "drafts" && <Sheets sheets={d?.sheets ?? []} tab={tab} picked={sheetId} onPick={(id) => { setSheetId(id === sheetId ? "" : id); setPage(1); }} onDecided={refresh} />}
      {tab === "drafts"
        ? <Table head={[t("head.lead"), "Stage", t("head.sentAt"), t("head.owner"), t("status")]} empty={t("noDrafts")}
            onRow={(i) => setOpen(d!.drafts![i]!.leadId)}
            rows={(d?.drafts ?? []).map((x) => [
              <span key="n" className="wrap"><b>{x.name}</b><span className="sub mono">{x.code}</span></span>,
              x.stage, <span key="s" title={day(x.sentAt)}>{ago(x.sentAt)}</span>, x.owner.name,
              x.done ? <Chip key="c" tone="ok">{t("statuses.done")}</Chip> : <Chip key="c" tone="warn">{t("statuses.todo")}</Chip>,
            ])} />
        : (tab !== "approvals" || sheetId) && <Rows rows={d?.rows?.items ?? []} onAct={setActing} />}
      {tab === "drafts" && <Note>{t("draftsNote")}</Note>}
      {pages > 1 && tab !== "drafts" && (
        <div className="row end">
          <button className="btn ghost sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>{t("prev")}</button>
          <span className="hint">{page} / {pages}</span>
          <button className="btn ghost sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>{t("next")}</button>
        </div>
      )}
      {acting && <ActModal row={acting} channel={d?.sheets.find((s) => s.id === acting.sheetId)?.channel ?? null} onClose={() => { setActing(null); void refresh(); }} />}
      {adding && <NumbersModal title={t("addTitle")} parsePath="/calls/parse" submitPath="/calls/sheets" done={t("added")} note={t("addNote")} onClose={() => { setAdding(false); void refresh(); }} />}
      {asking && <ListRequestsModal onClose={() => setAsking(false)} />}
      {open && <LeadDrawer ids={[]} id={open} onGo={setOpen} onClose={() => { setOpen(null); void refresh(); }} />}
    </>
  );
}

/** The sheets with their progress («120 / 300»); on «زوّدتها بنفسي» their approval; on «طلبات موافقة» the decision. */
function Sheets({ sheets, tab, picked, onPick, onDecided }: { sheets: CallSheetView[]; tab: CallsTab; picked: string; onPick: (id: string) => void; onDecided: () => void }) {
  const t = useTranslations("calls");
  const run = useAction();
  if (!sheets.length) return tab === "approvals" ? <Empty text={t("noApprovals")} icon="check" /> : null;
  const decide = (s: CallSheetView, approve: boolean) => {
    const reason = approve ? undefined : window.prompt(t("rejectReason"))?.trim();
    if (!approve && !reason) return;
    void run(async () => { await api.post(`/calls/sheets/${s.id}/decide`, { approve, ...(reason ? { reason } : {}) }); onDecided(); }, approve ? t("approved") : t("rejected"));
  };
  return (
    <div className="row" style={{ flexWrap: "wrap" }}>
      {sheets.map((s) => (
        <div key={s.id} className="card" style={{ padding: "8px 12px", minWidth: 220, outline: picked === s.id ? "2px solid var(--accent, #2563eb)" : undefined }}>
          <button className="link" onClick={() => onPick(s.id)} aria-pressed={picked === s.id}><b>{s.title}</b></button>
          <div className="hint">{s.owner.name} · {ago(s.createdAt)}{s.channel ? ` · ${s.channel}` : ""}</div>
          <div className="row">
            <span className="num">{num(s.done)} / {num(s.total)}</span>
            {s.status === "pending" && <Chip tone="warn">{t("pending")}</Chip>}
            {s.status === "rejected" && <Chip tone="bad">{t("rejectedChip")}</Chip>}
          </div>
          {s.status === "rejected" && s.reason && <div className="hint">{s.reason}</div>}
          {tab === "approvals" && (
            <div className="row">
              <button className="btn sm" onClick={() => decide(s, true)}><Icon name="check" />{t("approve")}</button>
              <button className="btn ghost sm" onClick={() => decide(s, false)}><Icon name="x" />{t("reject")}</button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function Rows({ rows, onAct }: { rows: CallRowView[]; onAct: (r: CallRowView) => void }) {
  const t = useTranslations("calls");
  return (
    <Table head={[t("head.number"), t("head.name"), t("head.sheet"), t("head.result"), t("head.comment"), ""]} empty={t("noRows")}
      rows={rows.map((r) => [
        <a key="p" className="mono" dir="ltr" href={`tel:${r.phone}`}>{r.phone}</a>,
        <span key="n" className="wrap">{r.name ?? "—"}{r.company && <span className="sub">{r.company}</span>}</span>,
        <span key="s" className="wrap">{r.sheetTitle}<span className="sub">{day(r.sentAt)}</span></span>,
        r.outcome ? <Chip key="o" tone={TONE[r.outcome]}>{t(`outcomes.${r.outcome}`)}</Chip> : <span key="o" className="hint">{t("statuses.todo")}</span>,
        <span key="c" className="wrap">{r.comment ?? ""}{r.leadId && <Chip tone="ok">{t("isLead")}</Chip>}</span>,
        r.mine ? <button key="a" className="btn sm" onClick={() => onAct(r)}><Icon name="phone" />{t("act")}</button> : "",
      ])} />
  );
}

/** The action on a row: «رد / مردش / مش مهتم / مهتم» and / or a comment; «مهتم» offers «حوّله ليد». */
function ActModal({ row, channel, onClose }: { row: CallRowView; channel: string | null; onClose: () => void }) {
  const t = useTranslations("calls");
  const run = useAction();
  const [outcome, setOutcome] = useState<CallOutcome | null>(row.outcome);
  const [comment, setComment] = useState("");
  const [lead, setLead] = useState(false);
  if (lead) return <NewLead onClose={onClose} onOpenLead={() => {}} from={{ path: `/calls/rows/${row.id}/lead`, name: row.name, company: row.company, phone: row.phone, channel }} />;
  const save = () => run(async () => {
    const r = await api.post<{ counted: boolean }>(`/calls/rows/${row.id}/action`, { ...(outcome ? { outcome } : {}), ...(comment.trim() ? { comment: comment.trim() } : {}) });
    if (outcome === "interested" && !row.leadId && window.confirm(t("toLeadAsk"))) { setLead(true); return; }
    onClose();
    return r;
  }, row.countsToday ? t("counted") : t("saved"));
  return (
    <Modal title={`${row.name ?? row.phone} · ${row.phone}`} onClose={onClose}>
      <div className="grid">
        <Field label={t("head.result")} wide>
          <div className="seg" role="group" aria-label={t("head.result")}>
            {CALL_OUTCOMES.map((o) => <button key={o} type="button" aria-pressed={outcome === o} onClick={() => setOutcome(o)}>{t(`outcomes.${o}`)}</button>)}
          </div>
        </Field>
        <Field label={t("head.comment")} wide><textarea value={comment} maxLength={1000} onChange={(e) => setComment(e.target.value)} placeholder={row.comment ?? ""} /></Field>
        <p className="hint wide">{row.countsToday ? t("countsToday") : t("countedAlready")}</p>
        <div className="row end wide">
          {!row.leadId && <button type="button" className="btn ghost" onClick={() => setLead(true)}><Icon name="users" />{t("toLead")}</button>}
          <button type="button" className="btn" disabled={run.busy || (!outcome && !comment.trim())} onClick={() => void save()}><Icon name="check" />{t("save")}</button>
        </div>
      </div>
    </Modal>
  );
}

/**
 * A sheet of numbers: typed (a number per line, then the name and company after a comma) or an Excel file (its number,
 * name and company columns), checked before sending. The salesperson's own (waits for Operations) and Manar's answer
 * to a List request use it.
 */
export function NumbersModal({ title, parsePath, submitPath, done, note, defaultTitle = "", onClose }: {
  title: string; parsePath: string; submitPath: string; done: string; note: string; defaultTitle?: string; onClose: () => void;
}) {
  const t = useTranslations("calls");
  const run = useAction();
  const settings = useSettings();
  const [name, setName] = useState(defaultTitle);
  const [channel, setChannel] = useState("");
  const [text, setText] = useState("");
  const [file, setFile] = useState<CallLinesView | null>(null);
  const lines = file ?? (text.trim() ? callLinesFromText(text) : null);
  const pick = (f: File | undefined) => {
    if (!f) return;
    const body = new FormData();
    body.append("file", f);
    void run(async () => setFile(await api.post<CallLinesView>(parsePath, body)));
  };
  const send = () => run(async () => {
    await api.post(submitPath, { title: name.trim(), ...(channel ? { channel } : {}), rows: lines!.rows });
    onClose();
  }, done);
  return (
    <Modal title={title} onClose={onClose}>
      <div className="grid">
        <Field label={t("sheetTitle")} req><input value={name} maxLength={120} placeholder={t("sheetTitleHint")} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Channel">
          <select value={channel} onChange={(e) => setChannel(e.target.value)}>
            <option value="">—</option>{activeValues(settings.data?.channels ?? []).map((c) => <option key={c} value={c}>{serverText(c)}</option>)}
          </select>
        </Field>
        <Field label={t("numbers")} wide>
          {file
            ? <div className="row"><Chip tone="ok">{t("fromFile", { n: num(file.rows.length) })}</Chip><button type="button" className="link" onClick={() => setFile(null)}>{t("clearFile")}</button></div>
            : <textarea dir="ltr" rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder={t("numbersHint")} />}
        </Field>
        {!file && (
          <div className="row wide">
            <label className="btn ghost sm">
              <Icon name="upload" />{t("upload")}
              <input type="file" hidden accept=".xlsx,.csv" aria-label={t("upload")} onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
            </label>
            <span className="hint">{t("uploadHint")}</span>
          </div>
        )}
        {lines && <p className="wide">{t("ready", { n: num(lines.rows.length) })}{lines.bad.length > 0 && <span className="hint"> · {t("bad", { lines: lines.bad.slice(0, 10).join("، ") })}</span>}</p>}
        <div className="wide"><Note>{note}</Note></div>
        <div className="row end wide">
          <button type="button" className="btn ghost" onClick={onClose}>{t("cancel")}</button>
          <button type="button" className="btn" disabled={run.busy || name.trim().length < 2 || !lines?.rows.length} onClick={() => void send()}><Icon name="send" />{t("send")}</button>
        </div>
      </div>
    </Modal>
  );
}
