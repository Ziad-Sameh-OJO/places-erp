"use client";
import { useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { CALL_OUTCOMES, NOT_ACTIVE_STATUSES, type CallOutcome, callLinesFromText } from "@places/domain";
import { activeValues, type CallDraftView, type CallLinesView, type CallRowView, type CallSheetView, type CallsPage as Page, type CallsTab } from "@places/contracts";
import { Card, Chip, DateInput, Empty, Field, Icon, Modal, Note, Table, Tabs, useAction } from "@/components/ui";
import { api } from "@/lib/api";
import { ago, day, num } from "@/lib/format";
import { useMe } from "@/lib/me";
import { useSettings } from "../leads/use-leads";
import { NewLead } from "../leads/new-lead";
import { LeadDrawer } from "../leads/lead-drawer";
import { EditLead } from "../leads/edit-lead";
import { useLead } from "../leads/use-lead";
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
  const [status, setStatus] = useState<"" | "todo" | "done" | "history">("");
  // client 14/12: «من … لـ …», by the day he called or the day the number reached him
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [dateBy, setDateBy] = useState<"acted" | "sent">("acted");
  const [quick, setQuick] = useState(false);
  const [draft, setDraft] = useState<{ d: CallDraftView; step: "act" | "move" } | null>(null);
  const [ownerId, setOwnerId] = useState("");
  const [page, setPage] = useState(1);
  const [acting, setActing] = useState<CallRowView | null>(null);
  const [adding, setAdding] = useState(false);
  const [asking, setAsking] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const query = new URLSearchParams({ tab, page: String(page), pageSize: String(PAGE), ...(sheetId ? { sheetId } : {}), ...(status ? { status } : {}), ...(ownerId ? { ownerId } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}), ...(from || to ? { dateBy } : {}) });
  const d = useQuery({ queryKey: [...KEY, query.toString()], queryFn: () => api.get<Page>(`/calls?${query}`), placeholderData: keepPreviousData }).data;
  const refresh = () => qc.invalidateQueries({ queryKey: KEY });
  const sells = !!me?.roles.some((r) => r === "sales" || r === "tl");
  const go = (k: CallsTab) => { setTab(k); setSheetId(""); setStatus(""); setPage(1); };
  const pages = Math.max(1, Math.ceil((d?.rows?.total ?? 0) / PAGE));
  const tabs: [CallsTab, string, number?][] = [["inventory", t("tabs.inventory")], ["own", t("tabs.own")], ["drafts", "Draft leads"]];
  if (d?.canApprove) tabs.push(["approvals", t("tabs.approvals"), d.pending]);
  if (d?.canReview) tabs.push(["reviews", t("tabs.reviews"), d.reviews]);
  const statuses = tab === "drafts" ? (["", "todo", "done", "history"] as const) : (["", "todo", "done"] as const);

  return (
    <>
      <Card>
        <div className="row">
          <span>{t.rich("today", { n: num(d?.today ?? 0), b: (c) => <b className="num">{c}</b> })}</span>
          <span className="hint">{t("todayHint")}</span>
          <span style={{ flex: 1 }} />
          {sells && can("tickets", "create") && <button className="btn ghost sm" onClick={() => setAsking(true)}><Icon name="send" />{t("askSheet")}</button>}
          {sells && can("calls", "edit") && <button className="btn ghost sm" onClick={() => setAdding(true)}><Icon name="upload" />{t("uploadSheet")}</button>}
          {sells && can("calls", "edit") && <button className="btn sm" onClick={() => setQuick(true)}><Icon name="plus" />{t("addOne")}</button>}
        </div>
      </Card>
      <Tabs items={tabs} value={tab} onChange={go} />
      <div className="row calls-filters">
        {(d?.people.length ?? 0) > 0 && tab !== "approvals" && (
          <select value={ownerId} onChange={(e) => { setOwnerId(e.target.value); setSheetId(""); setPage(1); }} aria-label={t("person")}>
            <option value="">{t("everyone")}</option>
            {d!.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        )}
        {tab !== "approvals" && tab !== "reviews" && <>
          <label className="calls-date"><span className="hint">{t("from")}</span><DateInput value={from} max={to || undefined} onChange={(e) => { setFrom(e.target.value); setPage(1); }} aria-label={t("from")} /></label>
          <label className="calls-date"><span className="hint">{t("to")}</span><DateInput value={to} min={from || undefined} onChange={(e) => { setTo(e.target.value); setPage(1); }} aria-label={t("to")} /></label>
          {(from || to) && <>
            <div className="seg" role="group" aria-label={t("dateBy")}>
              {(["acted", "sent"] as const).map((k) => <button key={k} aria-pressed={dateBy === k} onClick={() => { setDateBy(k); setPage(1); }}>{t(`dateBys.${k}`)}</button>)}
            </div>
            <button className="link" onClick={() => { setFrom(""); setTo(""); setPage(1); }}>{t("clearDates")}</button>
          </>}
        </>}
      </div>
      {d?.periodCalls !== null && d?.periodCalls !== undefined && <Note>{t.rich("periodCalls", { n: num(d.periodCalls), b: (c) => <b className="num">{c}</b> })}</Note>}
      <div className="row">
        {tab !== "drafts" && tab !== "approvals" && (d?.sheets.length ?? 0) > 0 && (
          <select value={sheetId} onChange={(e) => { setSheetId(e.target.value); setPage(1); }} aria-label={t("sheet")}>
            <option value="">{t("allSheets")}</option>
            {d!.sheets.filter((s) => s.status === "approved").map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
          </select>
        )}
        {tab !== "approvals" && tab !== "reviews" && (
          <div className="seg" role="group" aria-label={t("status")}>
            {statuses.map((s) => <button key={s} aria-pressed={status === s} onClick={() => { setStatus(s); setPage(1); }}>{t(`statuses.${s || "all"}`)}</button>)}
          </div>
        )}
      </div>
      {tab !== "drafts" && tab !== "reviews" && <Sheets sheets={d?.sheets ?? []} tab={tab} picked={sheetId} onPick={(id) => { setSheetId(id === sheetId ? "" : id); setPage(1); }} onDecided={refresh} />}
      {tab === "drafts"
        ? <Table head={[t("head.lead"), "Stage", t("head.sentAt"), t("head.owner"), t("status"), ""]} empty={status === "history" ? t("noHistory") : t("noDrafts")}
            rows={(d?.drafts ?? []).map((x) => [
              <button key="n" className="link wrap" onClick={() => setOpen(x.leadId)}><b>{x.name}</b><span className="sub mono">{x.code}</span></button>,
              x.stage, <span key="s" title={day(x.sentAt)}>{ago(x.sentAt)}</span>, x.owner.name,
              x.movedAt ? <Chip key="c" plain>{t("moved", { when: day(x.movedAt) })}</Chip> : x.done ? <Chip key="c" tone="ok">{t("statuses.done")}</Chip> : <Chip key="c" tone="warn">{t("statuses.todo")}</Chip>,
              !x.movedAt && x.owner.id === me?.employeeId ? <span key="a" className="row">
                <button className="btn sm" onClick={() => setDraft({ d: x, step: "act" })}><Icon name="phone" />{t("act")}</button>
                <button className="btn ghost sm" onClick={() => setDraft({ d: x, step: "move" })}><Icon name="users" />{t("moveToLeads")}</button>
              </span> : "",
            ])} />
        : tab === "reviews" ? <Reviews rows={d?.rows?.items ?? []} onDone={refresh} />
          : (tab !== "approvals" || sheetId) && <Rows rows={d?.rows?.items ?? []} onAct={setActing} />}
      {tab === "drafts" && <Note>{t("draftsNote")}</Note>}
      {pages > 1 && tab !== "drafts" && (
        <div className="row end">
          <button className="btn ghost sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>{t("prev")}</button>
          <span className="hint">{page} / {pages}</span>
          <button className="btn ghost sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>{t("next")}</button>
        </div>
      )}
      {quick && <QuickAdd onClose={() => { setQuick(false); void refresh(); }} />}
      {draft?.step === "act" && <DraftAct d={draft.d} onClose={() => { setDraft(null); void refresh(); }} />}
      {draft?.step === "move" && <DraftMove d={draft.d} onClose={() => { setDraft(null); void refresh(); }} />}
      {acting && (acting.fromInventory ? <ResultModal row={acting} onClose={() => { setActing(null); void refresh(); }} /> : <ActModal row={acting} channel={d?.sheets.find((s) => s.id === acting.sheetId)?.channel ?? null} onClose={() => { setActing(null); void refresh(); }} />)}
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
        r.phone ? <a key="p" className="mono" dir="ltr" href={`tel:${r.phone}`}>{r.phone}</a> : <span key="p" className="hint">—</span>,
        <span key="n" className="wrap">{r.name ?? "—"}{r.company && <span className="sub">{r.company}</span>}</span>,
        <span key="s" className="wrap">{r.sheetTitle}<span className="sub">{day(r.sentAt)}</span></span>,
        r.fromInventory && r.result ? <span key="o" className="wrap"><Chip tone={r.result === "Done" ? "ok" : r.result === "Not True" ? "bad" : "warn"}>{r.result}</Chip>{r.review && <span className="sub">{t(`review.${r.review}`)}{r.reviewReason ? ` · ${r.reviewReason}` : ""}</span>}</span>
          : r.outcome ? <Chip key="o" tone={TONE[r.outcome]}>{t(`outcomes.${r.outcome}`)}</Chip> : <span key="o" className="hint">{t("statuses.todo")}</span>,
        <span key="c" className="wrap">{r.comment ?? ""}{r.leadId && <Chip tone="ok">{t("isLead")}</Chip>}</span>,
        r.mine && r.review !== "approved" ? <button key="a" className="btn sm" onClick={() => onAct(r)}><Icon name="phone" />{t("act")}</button> : "",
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

/** Client 14/12 «+ رقم»: whatever he has — a number, a name, a company — none required on its own; it shows at once. */
function QuickAdd({ onClose }: { onClose: () => void }) {
  const t = useTranslations("calls");
  const run = useAction();
  const [v, setV] = useState({ phone: "", name: "", company: "" });
  const empty = !v.phone.trim() && !v.name.trim() && !v.company.trim();
  const save = () => run(async () => {
    await api.post("/calls/quick", Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x.trim()]).filter(([, x]) => x)));
    onClose();
  }, t("addedOne"));
  return (
    <Modal title={t("addOneTitle")} onClose={onClose}>
      <div className="grid">
        <Field label={t("head.number")}><input dir="ltr" inputMode="tel" value={v.phone} maxLength={20} onChange={(e) => setV({ ...v, phone: e.target.value })} /></Field>
        <Field label={t("head.name")}><input value={v.name} maxLength={120} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
        <Field label={t("company")} wide><input value={v.company} maxLength={160} onChange={(e) => setV({ ...v, company: e.target.value })} /></Field>
        <p className="hint wide">{t("addOneHint")}</p>
        <div className="row end wide">
          <button type="button" className="btn ghost" onClick={onClose}>{t("cancel")}</button>
          <button type="button" className="btn" disabled={run.busy || empty} onClick={() => void save()}><Icon name="check" />{t("save")}</button>
        </div>
      </div>
    </Modal>
  );
}

/** A number from the inventory: answered like Marwa — No Answer · Not True (its feedback required) · Done — then Manar reviews it. */
function ResultModal({ row, onClose }: { row: CallRowView; onClose: () => void }) {
  const t = useTranslations("calls");
  const run = useAction();
  const [result, setResult] = useState<string | null>(row.result);
  const [feedback, setFeedback] = useState(row.comment ?? "");
  const save = () => run(async () => {
    await api.post(`/calls/rows/${row.id}/result`, { result, ...(feedback.trim() ? { feedback: feedback.trim() } : {}) });
    onClose();
  }, row.countsToday ? t("counted") : t("saved"));
  return (
    <Modal title={`${row.name ?? row.phone} · ${row.phone}`} onClose={onClose}>
      <div className="grid">
        <p className="hint wide">{row.company}</p>
        <Field label={t("head.result")} wide>
          <div className="seg" role="group" aria-label={t("head.result")}>
            {NOT_ACTIVE_STATUSES.map((o) => <button key={o} type="button" aria-pressed={result === o} onClick={() => setResult(o)}>{o}</button>)}
          </div>
        </Field>
        <Field label="Feedback" wide req={result === "Not True"}><textarea value={feedback} maxLength={1000} onChange={(e) => setFeedback(e.target.value)} /></Field>
        <p className="hint wide">{t("resultNote")} · {row.countsToday ? t("countsToday") : t("countedAlready")}</p>
        <div className="row end wide">
          <button type="button" className="btn" disabled={run.busy || !result || (result === "Not True" && !feedback.trim())} onClick={() => void save()}><Icon name="check" />{t("save")}</button>
        </div>
      </div>
    </Modal>
  );
}

/** Manar's «مراجعة»: each salesperson's result on a number from the inventory; approved, it goes to the Not Active. */
function Reviews({ rows, onDone }: { rows: CallRowView[]; onDone: () => void }) {
  const t = useTranslations("calls");
  const run = useAction();
  const decide = (r: CallRowView, approve: boolean) => {
    const reason = approve ? undefined : window.prompt(t("rejectReason"))?.trim();
    if (!approve && !reason) return;
    void run(async () => { await api.post(`/calls/rows/${r.id}/review`, { approve, ...(reason ? { reason } : {}) }); onDone(); }, approve ? t("reviewApproved") : t("rejected"));
  };
  return (
    <Table head={[t("head.owner"), t("head.number"), t("head.name"), t("head.result"), "Feedback", ""]} empty={t("noReviews")}
      rows={rows.map((r) => [
        <span key="o" className="wrap">{r.owner.name}{r.actedAt && <span className="sub">{ago(r.actedAt)}</span>}</span>,
        <span key="p" className="mono" dir="ltr">{r.phone || "—"}</span>,
        <span key="n" className="wrap">{r.name ?? "—"}{r.company && <span className="sub">{r.company}</span>}</span>,
        <Chip key="r" tone={r.result === "Done" ? "ok" : r.result === "Not True" ? "bad" : "warn"}>{r.result}</Chip>,
        <span key="f" className="wrap">{r.comment ?? ""}</span>,
        <span key="a" className="row">
          <button className="btn sm" onClick={() => decide(r, true)}><Icon name="check" />{t("approve")}</button>
          <button className="btn ghost sm" onClick={() => decide(r, false)}><Icon name="x" />{t("reject")}</button>
        </span>,
      ])} />
  );
}

/** An action on a Draft lead: how the call went and / or his feedback; one call that day. */
function DraftAct({ d, onClose }: { d: CallDraftView; onClose: () => void }) {
  const t = useTranslations("calls");
  const run = useAction();
  const [outcome, setOutcome] = useState<CallOutcome | null>(null);
  const [feedback, setFeedback] = useState("");
  const save = () => run(async () => {
    await api.post(`/calls/drafts/${d.leadId}/action`, { ...(outcome ? { outcome } : {}), ...(feedback.trim() ? { feedback: feedback.trim() } : {}) });
    onClose();
  }, t("saved"));
  return (
    <Modal title={`${d.name} · ${d.code}`} onClose={onClose}>
      <div className="grid">
        <Field label={t("head.result")} wide>
          <div className="seg" role="group" aria-label={t("head.result")}>
            {CALL_OUTCOMES.map((o) => <button key={o} type="button" aria-pressed={outcome === o} onClick={() => setOutcome(o)}>{t(`outcomes.${o}`)}</button>)}
          </div>
        </Field>
        <Field label="Feedback" wide><textarea value={feedback} maxLength={1000} onChange={(e) => setFeedback(e.target.value)} /></Field>
        <p className="hint wide">{t("draftActNote")}</p>
        <div className="row end wide">
          <button type="button" className="btn" disabled={run.busy || (!outcome && !feedback.trim())} onClick={() => void save()}><Icon name="check" />{t("save")}</button>
        </div>
      </div>
    </Modal>
  );
}

/** «حوّلها لليدز بتاعتي»: edit what he wants first (the lead's own form), then it joins his leads; the Draft leads keep it as history. */
function DraftMove({ d, onClose }: { d: CallDraftView; onClose: () => void }) {
  const t = useTranslations("calls");
  const run = useAction();
  const [editing, setEditing] = useState(false);
  const lead = useLead(editing ? d.leadId : null);
  const move = () => run(async () => { await api.post(`/calls/drafts/${d.leadId}/move`, {}); onClose(); }, t("movedDone"));
  if (editing && lead.data) return <EditLead l={lead.data} onClose={() => { setEditing(false); void move(); }} />;
  return (
    <Modal title={t("moveTitle", { name: d.name })} onClose={onClose}>
      <div className="grid">
        <p className="wide">{t("moveAsk")}</p>
        <Note>{t("moveNote")}</Note>
        <div className="row end wide">
          <button type="button" className="btn ghost" onClick={onClose}>{t("cancel")}</button>
          <button type="button" className="btn ghost" disabled={run.busy || editing} onClick={() => setEditing(true)}><Icon name="file" />{t("editFirst")}</button>
          <button type="button" className="btn" disabled={run.busy} onClick={() => void move()}><Icon name="check" />{t("moveNow")}</button>
        </div>
      </div>
    </Modal>
  );
}
