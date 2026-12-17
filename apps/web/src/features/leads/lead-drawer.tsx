"use client";
import { LeadTagsButton } from "./lead-tags";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { LeadDetail, LeadLogRow } from "@places/contracts";
import { LEAD_PIPELINE, STAGE_PICKER, type LeadStage, isQualifiedAfter, missingPhone, needsCancelReason, stageLabel, whatsappNumber } from "@places/domain";
import { CancelReasonModal } from "./cancel-reason";
import { Drawer, Stepper } from "@/components/blocks";
import { Chip, Empty, Field, Icon, Modal, Note, Tabs, useAction, useToast } from "@/components/ui";
import type { Settings } from "@places/contracts";
import { useFields, useMe } from "@/lib/me";
import { ago, day, dayTime, money, num } from "@/lib/format";
import { api } from "@/lib/api";
import { serverText } from "@/lib/server-text";
import { StageChip, Who, slaText, slaTone } from "./lead-bits";
import { useAddComment, useLead, useLogCall, useRefreshLead } from "./use-lead";
import { useSendNewLead } from "./use-new-leads";
import { WhatsAppQuestion } from "./whatsapp-question";
import { useLeadOptions } from "./use-leads";
import { Visits } from "./visits";
import { useRecommendations } from "./recommendations";
import { LeadUnitsTab } from "./unit-journey";
import { EditLead } from "./edit-lead";
import { DealForm } from "../deals/deal-form";
import { useRecent } from "@/lib/quick";

/** The pipeline the stepper shows (demo PIPE); the side stages (No Answer, Hold…) hide it. */
const PIPE = LEAD_PIPELINE;

type DrawerTab = "overview" | "units" | "visits" | "activity" | "logs";
/** Client 16/12 (Nancy): each tab of the drawer is a part of its own. */
const TAB_PART: Record<DrawerTab, string> = { overview: "drawerOverview", units: "drawerUnits", visits: "drawerShowings", activity: "drawerActivity", logs: "drawerLogs" };

/**
 * The demo's lead drawer: «نظرة عامة» (stepper, details, change the stage) and «Activity» (comment + timeline).
 * «الوحدات» (2.12), «الزيارات» (1.9). Prev / next walk the list the drawer was opened from.
 */
/** `visit`: opened by a drop on the Kanban's Visit / Meeting lane (1.32) — straight on «الزيارات» with that kind. */
export function LeadDrawer({ ids, id, onGo, onClose, visit }: { ids: string[]; id: string; onGo: (id: string) => void; onClose: () => void; visit?: "Visit" | "Meeting" | undefined }) {
  const t = useTranslations("leads");
  const { part } = useMe();
  const lead = useLead(id);
  const [tab, setTab] = useState<DrawerTab>(visit ? "visits" : "overview");
  const recs = useRecommendations(id, part("leads", "drawerUnits"));
  const [visitKind, setVisitKind] = useState<"Visit" | "Meeting">(visit ?? "Visit");
  const [dealFor, setDealFor] = useState<string | null>(null); // «سجّل الصفقة» open on this lead
  const qc = useQueryClient();
  const refresh = useRefreshLead();
  // the form's lead list changes with the lead's stage: read it again when the form opens from here
  const openDeal = (leadId: string) => { void qc.invalidateQueries({ queryKey: ["deals", "form"] }); setDealFor(leadId); };
  const at = ids.indexOf(id);
  const prev = at > 0 ? ids[at - 1] : undefined, next = at >= 0 && at < ids.length - 1 ? ids[at + 1] : undefined;
  const l = lead.data;
  useRecent("lead", id, l?.name); // 0.14
  if (lead.error) return <Drawer title={t("drawer.notFound")} onClose={onClose}><Empty text={lead.error.message} /></Drawer>;
  if (!l) return <Drawer title="…" onClose={onClose}><p className="hint">{t("drawer.loading")}</p></Drawer>;
  const every: [DrawerTab, string, (number | undefined)?][] = [
    ["overview", t("drawer.overview")], ["units", t("drawer.units"), recs.data?.items.length], ["visits", t("drawer.visits"), l.visits.length], ["activity", "Activity", comments(l).length],
    ...(l.canSeeLogs ? [["logs", "Logs", l.logCount ?? undefined] as [DrawerTab, string, number | undefined]] : []),
  ];
  const tabs = every.filter(([k]) => part("leads", TAB_PART[k]));
  const shown = tabs.some(([k]) => k === tab) ? tab : tabs[0]?.[0] ?? null;
  return (
    <Drawer title={l.name} sub={l.channel ? `${l.code} · ${l.channel}` : l.code} onClose={onClose}
      {...(prev ? { onPrev: () => onGo(prev) } : {})} {...(next ? { onNext: () => onGo(next) } : {})}
      {...(ids.length > 1 && at >= 0 ? { position: `${at + 1}/${ids.length}` } : {})}
      chips={<>
        {l.kind === "broker" && <Chip tone="info">Broker</Chip>}
        <StageChip stage={l.stage} />
        {l.qualified && <Chip tone="ok">Qualified</Chip>}
        {l.sla && <Chip tone={slaTone(l.sla)}>{slaText(l.sla, t)}</Chip>}
        {l.ownedByTelesales && <Chip tone="info">{t("drawer.withTelesales")}</Chip>}
        {l.noAnswerCount > 0 && <Chip tone="warn">{t("drawer.noAnswer", { count: l.noAnswerCount, rotation: l.rotation })}</Chip>}
        <LeadTagsButton leadId={l.id} ownerId={l.assignedTo?.id ?? null} />
      </>}>
      {/* a closed tab isn't offered; the one asked for (a Kanban drop opens «الزيارات») falls back to the first open one */}
      <Tabs value={shown ?? tab} onChange={setTab} items={tabs} />
      {dealFor && <DealForm leadId={dealFor} onClose={() => setDealFor(null)} onSaved={() => { setDealFor(null); void refresh(dealFor); }} />}
      {shown === "overview" ? <Overview l={l} onDeal={openDeal} onArchived={onClose} /> : shown === "units" ? <LeadUnitsTab key={l.id} id={l.id} name={l.name} /> : shown === "visits" ? <Visits key={l.id} l={l} kind={visitKind} />
        : shown === "logs" ? <Logs id={l.id} /> : shown === "activity" ? <Activity key={l.id} l={l} onDeal={openDeal} onGone={onClose} onVisit={(k) => { setVisitKind(k); setTab("visits"); }} />
        : <Note>{t("drawer.allClosed")}</Note>}
    </Drawer>
  );
}

function Overview({ l, onDeal, onArchived }: { l: LeadDetail; onDeal: (id: string) => void; onArchived: () => void }) {
  const t = useTranslations("leads.drawer");
  const tf = useTranslations("leads.form");
  const { part } = useMe();
  const onPipe = PIPE.includes(l.stage as LeadStage);
  const fields = useFields("leads"); // M-09: a hidden field has no row (the API blanks it too)
  // 14.4 (management meeting): the space, rent or sale, the finishing, the company, the campaign, the post, who entered
  // it and the area first; then the rest
  const kv: [string, React.ReactNode, string?][] = [
    ["Space", l.space != null ? t("sqm", { n: num(l.space) }) : "—", "space"], ["Type", l.type || "—", "type"],
    ["Condition", l.condition ? serverText(l.condition) : "—", "condition"], [t("company"), l.company ?? "—", "company"],
    ["Campaign", l.campaign?.name ?? "—", "campaign"], [t("post"), l.post ?? "—", "post"],
    [t("enteredBy"), <Who key="c" person={l.createdBy} />], ["Area", l.area ? serverText(l.area) : "—", "area"],
    [t("propertyType"), l.propertyType ?? "—", "propertyType"],
    // client 17/12: on a broker's lead, whose number it is
    [t("mobile"), l.phones.length ? <>{l.phones.map((p) => <span key={p} className="mono">{p}<br /></span>)}{l.kind === "broker" && l.phoneOwner && <small className="hint">{tf(l.phoneOwner === "client" ? "phoneOfClient" : "phoneOfBroker")}</small>}</> : "—", "phones"], // none on a «Safwat Deals» lead (client 2/12)
    [t("whatsappUsername"), l.whatsappUsername ? <span className="mono" dir="ltr">@{l.whatsappUsername}</span> : "—", "phones"], // client 10/12
    [t("email"), l.email ? <span className="mono" dir="ltr">{l.email}</span> : "—", "phones"], // client 2/12: shown and hidden with the mobiles (M-09)
    ["Budget", `${money(l.budget)}${l.budget && l.budgetUnit === "sqm" ? " / m²" : ""}`, "budget"], ["Channel", l.channel ? [l.channel, l.channelType].filter(Boolean).join(" · ") : "—", "channel"], // «Instagram · Reel» (22 Nov)
    ...(l.referrerName ? [[t("referrer"), l.referrerName, "channel"] as [string, React.ReactNode, string]] : []), // client 17/12
    ["Sales", <Who key="w" person={l.assignedTo} />], [t("cameIn"), `${day(l.createdAt)} · ${ago(l.createdAt)}`],
  ];
  return (
    <>
      {onPipe && <Stepper stages={PIPE.map(stageLabel)} current={stageLabel(l.stage)} />}
      {/* client 10/12: came with only a WhatsApp username — an Alarm on the lead until a mobile is written */}
      {missingPhone(l) && <Note kind="warn"><b>{t("missingPhone")}</b> {t("missingPhoneSub", { user: l.whatsappUsername ?? "" })}</Note>}
      {l.tlNote && <Note kind="warn"><b>{t("tlNote")}</b> {l.tlNote.text}</Note>}{/* 1.33 */}
      <dl className="kv">{kv.filter(([, , f]) => !f || fields.shows(f)).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {l.note && <div className="quote">{l.note}</div>}
      <LeadActions l={l} onDeal={onDeal} onArchived={onArchived} />
      <NewLeadAction l={l} />
      {/* keyed by the lead (a new lead resets their state), each its own key: siblings with one key make React warn */}
      {l.canWriteTlNote && part("leads", "btnTlNote") && <TlNote key={`tl-${l.id}`} l={l} />}
      {/* the card holds two parts: the move («اسحب الليد وحوّله») and the comment for the Team Leader */}
      {l.canTransfer && part("leads", "btnReassign", "btnTlComment") && <Reassign key={`re-${l.id}`} l={l} />}
    </>
  );
}

/**
 * Demo «اسحب الليد وحوّله» (1.14, M-01 4.1): Operations, the Sales Director and the admin hand the lead to another
 * salesperson; that salesperson's next turn in the rotation is used up (Q2).
 */
function TlNote({ l }: { l: LeadDetail }) {
  const t = useTranslations("leads.drawer");
  const run = useAction();
  const refresh = useRefreshLead();
  const [note, setNote] = useState(l.tlNote?.text ?? "");
  return (
    <form className="card flat" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api.put(`/leads/${l.id}/tl-note`, { note }); await refresh(l.id); }, t("tlNoteSaved")); }}>
      <div className="card-head"><h3><span className="ico"><Icon name="star" /></span><span>{t("tlNoteTitle")}</span></h3></div>
      <div className="row">
        <input value={note} maxLength={500} placeholder={t("tlNotePlaceholder")} aria-label={t("tlNoteTitle")} onChange={(e) => setNote(e.target.value)} />
        <button className="btn ghost">{t("tlNoteSave")}</button>
      </div>
    </form>
  );
}

function Reassign({ l }: { l: LeadDetail }) {
  const t = useTranslations("leads.drawer");
  const { part } = useMe();
  const moves = part("leads", "btnReassign"), commenting = part("leads", "btnTlComment"); // client 16/12 (Nancy)
  const run = useAction();
  const refresh = useRefreshLead();
  const people = useLeadOptions().data?.assignable ?? [];
  const [to, setTo] = useState(l.assignedTo?.id ?? "");
  const [showOld, setShowOld] = useState(false); // 14.7: no by default
  const [note, setNote] = useState(""); // Nancy 16/12: for the (new) salesperson's Team Leader, not the salesperson
  const name = people.find((p) => p.id === to)?.name ?? "";
  const moving = !!to && to !== l.assignedTo?.id, tlComment = note.trim();
  const submit = () => {
    if (moving) {
      if (confirm(t("moveConfirm", { name: l.name, to: name }))) void run(async () => { await api.post(`/leads/${l.id}/assign`, { to, showOldComments: showOld, ...(tlComment ? { tlComment } : {}) }); setNote(""); await refresh(l.id); }, t("reassigned", { name }));
    } else if (tlComment) void run(async () => { await api.post(`/leads/${l.id}/tl-comment`, { text: tlComment }); setNote(""); await refresh(l.id); }, t("tlCommentSent"));
  };
  return (
    <form className="card flat" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <div className="card-head"><h3><span className="ico"><Icon name="swap" /></span><span>{t("reassignTitle")}<small>{t("reassignSub")}</small></span></h3></div>
      <div className="row">
        {moves && <select value={to} onChange={(e) => setTo(e.target.value)} aria-label={t("moveTo")}>
          {!l.assignedTo && <option value="">{t("pickSales")}</option>}
          {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>}
        <button className="btn ghost" disabled={!moving && !tlComment}><Icon name={moving ? "swap" : "send"} />{moving ? t("move") : t("tlCommentSend")}</button>
      </div>
      {moves && <label className="tog"><input type="checkbox" checked={showOld} onChange={(e) => setShowOld(e.target.checked)} /><span>{t("showOldComments")}</span></label>}
      {commenting && <>
        <Field label={t("tlComment")} wide>
          <textarea value={note} maxLength={1000} rows={2} placeholder={t("tlCommentPlaceholder")} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <p className="hint">{t("tlCommentHint")}</p>
      </>}
    </form>
  );
}

/** Demo «غيّر المرحلة». Visit / Meeting need a time and units first (1.9): they open «الزيارات» with that kind. */
function StageCard({ l, onVisit, onDeal, onGone }: { l: LeadDetail; onVisit: (k: "Visit" | "Meeting") => void; onDeal: (id: string) => void; onGone: () => void }) {
  const t = useTranslations("leads.drawer");
  const { can, part } = useMe();
  const run = useAction();
  const toast = useToast();
  const refresh = useRefreshLead();
  const [ask, setAsk] = useState(false); // «بعتله واتساب؟» right after No Answer (1.18)
  const [cancelling, setCancelling] = useState(false); // Cancellation asks for its reason first (client, 22 Nov)
  const pick = (stage: LeadStage, extra: { reason?: string; note?: string } = {}) => {
    if (stage === l.stage) return;
    if (stage === "Visit" || stage === "Meeting") { onVisit(stage); toast(t("setVisit", { kind: stageLabel(stage) })); return; }
    if (needsCancelReason(stage) && !extra.reason) { setCancelling(true); return; }
    const qualifies = !l.qualified && isQualifiedAfter(false, stage);
    // refreshed even when refused (e.g. the lead was taken away meanwhile): the drawer then shows why
    void run(async () => {
      try {
        const moved = await api.patch<{ toDraftAdmin?: boolean }>(`/leads/${l.id}/stage`, { stage, ...extra });
        // 1.27: it left this person for Operations' Draft Admin — the drawer closes instead of turning into «مش موجود»
        if (moved.toDraftAdmin) { onGone(); toast(t("stageToOps", { stage: serverText(stageLabel(stage)) })); return; }
        toast(qualifies ? t("stageQualified", { stage: serverText(stageLabel(stage)) }) : t("stageNow", { stage: serverText(stageLabel(stage)) }));
        if (stage === "No Answer") setAsk(true);
        if (stage === "Done Deal" && !l.hasDeal && can("deals", "create") && part("leads", "btnRecordDeal")) onDeal(l.id); // demo: Done Deal opens «سجّل صفقة»
      } finally { await refresh(l.id); }
    });
  };
  return (
    <section className="card flat">
      {ask && <WhatsAppQuestion lead={l} onClose={() => setAsk(false)} />}
      {cancelling && <CancelReasonModal name={l.name} onClose={() => setCancelling(false)}
        onSave={(reason, note) => { setCancelling(false); pick("Cancellation", { reason, ...(note ? { note } : {}) }); }} />}
      <div className="card-head"><h3><span className="ico"><Icon name="layers" /></span><span>{t("changeStage")}</span></h3></div>
      {[STAGE_PICKER.main, STAGE_PICKER.side].map((row, i) => (
        <div key={i} className={`stage-grid ${i ? "stage-side" : ""}`}>
          {row.map((s) => <button key={s} className={`stage-btn ${s === l.stage ? "on" : ""}`} onClick={() => pick(s)}>{serverText(stageLabel(s))}</button>)}
        </div>
      ))}
      <p className="hint">{t("stageHint")}</p>
    </section>
  );
}

/**
 * The overview's buttons (demo leads.js leadDrawer): «اتصل · واتساب · إيميل» (client 2/12: «اتصل» also logs the call
 * that «سجّل مكالمة» used to, 1.10 — the SLA, the calls counts and the KPIs read it) · «تعديل البيانات» («leads: edit»;
 * Telesales only on a lead she holds) · «أرشفة» («leads: delete»; asks which Draft tab, then «متأكد؟») · «سجّل الصفقة»
 * on a Done Deal with no deal yet.
 */
function LeadActions({ l, onDeal, onArchived }: { l: LeadDetail; onDeal: (id: string) => void; onArchived: () => void }) {
  const t = useTranslations("leads.drawer");
  const { me, can, part } = useMe();
  const run = useAction();
  const logCall = useLogCall();
  const contact = part("leads", "btnContact"); // client 16/12 (Nancy): each of these buttons is a part of the drawer
  const refresh = useRefreshLead();
  const [editing, setEditing] = useState(false);
  const telesales = !!me?.roles.includes("telesales");
  // gone from every list: the leads and the tiles
  const [archiving, setArchiving] = useState(false);
  const archive = (to: "admin" | "draft") => void run(async () => {
    await api.post(`/leads/${l.id}/archive`, { to });
    onArchived();
    await refresh(l.id);
  }, t("archived", { name: l.name, tab: t(`archiveTo.${to}`) }));
  const phone = l.phones[0]; // several mobiles: the first
  const wa = phone ? whatsappNumber(phone) : null;
  const noPhone = t("noPhone"), noEmail = t("noEmail");
  return (
    <div className="row">
      {editing && <EditLead l={l} onClose={() => setEditing(false)} />}
      {archiving && <ArchiveModal name={l.name} onClose={() => setArchiving(false)} onPick={(to) => { setArchiving(false); archive(to); }} />}
      {contact && <>
        {phone ? <a className="btn ghost" href={`tel:${phone}`} onClick={() => { if (can("leads", "edit")) void run(() => logCall(l.id), t("callLogged")); }}><Icon name="phone" />{t("call")}</a>
          : <button className="btn ghost" disabled title={noPhone}><Icon name="phone" />{t("call")}</button>}
        {wa ? <a className="btn ghost" href={`https://wa.me/${wa}`} target="_blank" rel="noopener noreferrer"><Icon name="chat" />{t("whatsapp")}</a>
          : <button className="btn ghost" disabled title={noPhone}><Icon name="chat" />{t("whatsapp")}</button>}
        {l.email ? <a className="btn ghost" href={`mailto:${l.email}`}><Icon name="mail" />{t("emailBtn")}</a>
          : <button className="btn ghost" disabled title={noEmail}><Icon name="mail" />{t("emailBtn")}</button>}
      </>}
      {can("leads", "edit") && part("leads", "btnEditData") && (!telesales || l.ownedByTelesales) && <button className="btn ghost" onClick={() => setEditing(true)}>{t("edit")}</button>}
      {can("leads", "delete") && part("leads", "btnArchive") && <button className="btn ghost" onClick={() => setArchiving(true)}><Icon name="x" />{t("archive")}</button>}
      {l.stage === "Done Deal" && !l.hasDeal && can("deals", "create") && part("leads", "btnRecordDeal") && <button className="btn" onClick={() => onDeal(l.id)}><Icon name="handshake" />{t("logDeal")}</button>}
    </div>
  );
}

/** «أرشفة» (client 2/12): where to — «Draft Admin» or «Taken back» — then «متأكد؟» before anything moves. */
function ArchiveModal({ name, onClose, onPick }: { name: string; onClose: () => void; onPick: (to: "admin" | "draft") => void }) {
  const t = useTranslations("leads.drawer");
  const [to, setTo] = useState<"admin" | "draft" | null>(null);
  return (
    <Modal title={`${t("archive")} · ${name}`} onClose={onClose}>
      {to ? <>
        <p>{t("archiveSure", { tab: t(`archiveTo.${to}`) })}</p>
        <div className="row end">
          <button className="btn ghost" onClick={() => setTo(null)}>{t("no")}</button>
          <button className="btn" onClick={() => onPick(to)}>{t("yes")}</button>
        </div>
      </> : <>
        <p>{t("archiveWhere")}</p>
        <div className="row end">
          {(["admin", "draft"] as const).map((k) => <button key={k} className="btn ghost" onClick={() => setTo(k)}>{t(`archiveTo.${k}`)}</button>)}
        </div>
      </>}
    </Modal>
  );
}

/**
 * Demo «ابعته كـ New Lead» (1.17, M-01 2.3): a lead Telesales holds after the third No Answer rotation that became
 * Interested goes to Operations; until they decide, «مستني قرار الأوبريشن».
 */
function NewLeadAction({ l }: { l: LeadDetail }) {
  const t = useTranslations("leads.drawer");
  const { can, part } = useMe();
  const run = useAction();
  const send = useSendNewLead();
  if (l.newLeadPending) return <div className="row"><Chip tone="warn">{t("waitingOps")}</Chip></div>;
  if (!l.ownedByTelesales || l.stage !== "Interested" || !can("leads", "edit") || !part("leads", "btnSendNewLead")) return null;
  return (
    <div className="row">
      <button className="btn" onClick={() => void run(() => send(l.id), t("sentToOps"))}><Icon name="send" />{t("sendNewLead")}</button>
    </div>
  );
}

/** Demo «Activity»: a comment (or a call's result) on top, then the timeline, newest first. */
/**
 * People's comments; what the system records goes to «Logs» (client meeting, 4 Nov · 1.25) — except a Showing / Meeting
 * (client 14/12): booked («Showing pending · when · on: units»), changed, done or not, each shows here as a comment too.
 */
const COMMENT_KINDS = new Set(["comment", "visit", "meeting", "tl_comment"]);
const comments = (l: LeadDetail) => l.activities.filter((a) => COMMENT_KINDS.has(a.kind));

function Activity({ l, onVisit, onDeal, onGone }: { l: LeadDetail; onVisit: (k: "Visit" | "Meeting") => void; onDeal: (id: string) => void; onGone: () => void }) {
  const t = useTranslations("leads.drawer");
  const { can, part } = useMe();
  const run = useAction();
  const add = useAddComment();
  const [text, setText] = useState("");
  const mine = comments(l);
  const stage = can("leads", "edit") && part("leads", "btnStage"); // client 16/12 (Nancy): «تغيير المرحلة والكومنت»
  return (
    <>
      {stage && <StageCard l={l} onVisit={onVisit} onDeal={onDeal} onGone={onGone} />}
      {stage && (
        <form className="row" onSubmit={(e) => { e.preventDefault(); const body = text.trim(); if (body) void run(async () => { await add(l.id, body); setText(""); }); }}>
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder={t("commentPlaceholder")} required maxLength={2000} aria-label={t("comment")} />
          <button className="btn ghost">{t("add")}</button>
        </form>
      )}
      {mine.length
        ? <div className="timeline">{mine.map((a) => <div key={a.id}>{a.kind === "tl_comment" && <><Chip tone="warn">{t("tlCommentTag")}</Chip> </>}{serverText(a.text)}<small>{a.by?.name ?? t("system")} · {dayTime(a.at)}</small></div>)}</div>
        : <Empty text={t("noComments")} icon="clock" />}
    </>
  );
}

const SOURCE_TONE: Record<LeadLogRow["source"], "" | "info" | "warn"> = { auto: "", comment: "info", audit: "warn" };

/** «Logs» (1.25): everything recorded on the lead, newest first, each line tagged تلقائي / كومنت / Audit. */
function Logs({ id }: { id: string }) {
  const t = useTranslations("leads.drawer");
  const { can } = useMe();
  const logs = useQuery({ queryKey: ["lead", id, "logs"], queryFn: () => api.get<LeadLogRow[]>(`/leads/${id}/logs`) });
  return (
    <>
      {can("access", "edit") && <LogRoles />}
      {logs.error ? <Empty text={logs.error.message} />
        : !logs.data ? <p className="hint">{t("loading")}</p>
        : !logs.data.length ? <Empty text={t("noLogs")} icon="clock" />
        : (
          <div className="timeline">
            {logs.data.map((x) => (
              <div key={x.id}>
                <Chip tone={SOURCE_TONE[x.source]}>{t(`source.${x.source}`)}</Chip> {serverText(x.text)}
                <small>{x.by?.name ?? t("system")} · {dayTime(x.at)}</small>
              </div>
            ))}
          </div>
        )}
    </>
  );
}

/**
 * Demo «مين يشوف الـ Logs», in the Logs tab for whoever manages access: every role but the admin (who always sees
 * them), for all leads. The ticks live here and one save goes out half a second after the last click, with the
 * whole list — saving on every click from the server's last answer lost clicks made before it came back.
 */
function LogRoles() {
  const t = useTranslations("leads.drawer");
  const qc = useQueryClient();
  const run = useAction();
  const settings = useQuery({ queryKey: ["settings"], queryFn: () => api.get<Settings>("/settings") });
  const roles = useQuery({ queryKey: ["roles"], queryFn: () => api.get<{ key: string; label: string }[]>("/access/roles") });
  const chosen = settings.data?.leadLogRoles;
  const [picked, setPicked] = useState<string[] | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const now = picked ?? chosen ?? [];
  const toggle = (key: string, on: boolean) => {
    const next = on ? [...now.filter((k) => k !== key), key] : now.filter((k) => k !== key);
    setPicked(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void run(async () => {
      await api.put("/leads/log-roles", { roles: next });
      await qc.invalidateQueries({ queryKey: ["settings"] });
      setPicked(null);
    }, t("saved")), 500);
  };
  return (
    <section className="card flat">
      <div className="card-head"><h3><span className="ico"><Icon name="lock" /></span><span>{t("logRoles")}<small>{t("logRolesSub")}</small></span></h3></div>
      {roles.data && chosen ? (
        <div className="row">
          {roles.data.filter((r) => r.key !== "admin").map((r) => (
            <label key={r.key} className="tog"><input type="checkbox" checked={now.includes(r.key)} onChange={(e) => toggle(r.key, e.target.checked)} /><span>{serverText(r.label)}</span></label>
          ))}
        </div>
      ) : <p className="hint">{t("loading")}</p>}
    </section>
  );
}
