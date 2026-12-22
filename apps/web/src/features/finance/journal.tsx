"use client";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { EntrySaved, EntryView, MoveEffect, PeriodView, YearCloseView } from "@places/contracts";
import { DateInput, Chip, Empty, Icon, Modal, Note, Table, Tabs, useAction, useConfirm } from "@/components/ui";
import { api } from "@/lib/api";
import { useFields, useMe } from "@/lib/me";
import { money } from "./money";
import { serverText } from "@/lib/server-text";
import { EntryForm } from "./entry-form";
import { printBlock } from "./print";
import { useAccountLabel, useEntry, useJournal, useRefreshFinance, type JournalQuery } from "./use-finance";

const PAGE = 25;

/**
 * 9.5 · دفتر اليومية + 9.13 «قيد يومية جديد» + 9.8 the periods and «اقفل الشهر / الربع». «القيود الأوتوماتيك» (client
 * 2/12): what the system posted by itself, why, and the accountant's «اتراجع»; the notification links here (?auto · ?entry).
 */
export function Journal() {
  const t = useTranslations("finance");
  const { can, part } = useMe();
  const [f, setF] = useState<JournalQuery>({});
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const [form, setForm] = useState(false);
  const [saved, setSaved] = useState<EntrySaved | null>(null);
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (p.has("auto")) setF({ auto: "true", ...(p.has("unreviewed") ? { unreviewed: "true" } : {}) });
    setOpen(p.get("entry"));
  }, []);
  const auto = f.auto === "true";
  const q = useJournal(f, page, PAGE);
  // M-09: a hidden memo has no column and no search; a hidden amount no column or totals; no new entry without the amount
  const fields = useFields("finance");
  const set = (k: keyof JournalQuery, v: string) => { setF((o) => ({ ...o, [k]: v || undefined })); setPage(1); };
  const d = q.data;
  const tab = (k: "all" | "auto") => { setF(k === "auto" ? { auto: "true" } : {}); setPage(1); };
  return (
    <>
      <Tabs<"all" | "auto"> value={auto ? "auto" : "all"} onChange={tab} items={[["all", t("journal.all")], ["auto", t("journal.auto")]]} />
      {!auto && <Periods />}
      {!auto && <Years />}
      {auto && <Note>{t("journal.autoNote")}</Note>}
      <div className="row">
        {fields.shows("memo") && <input type="search" placeholder={t("journal.search")} onChange={(e) => set("q", e.target.value)} />}
        <label className="hint">{t("common.from")} <DateInput onChange={(e) => set("from", e.target.value)} /></label>
        <label className="hint">{t("common.until")} <DateInput onChange={(e) => set("to", e.target.value)} /></label>
        {auto && <label className="hint"><input type="checkbox" checked={f.unreviewed === "true"} onChange={(e) => set("unreviewed", e.target.checked ? "true" : "")} /> {t("journal.unreviewed")}</label>}
        <span className="spacer" />
        {can("finance", "create") && part("finance", "btnJournal") && fields.edits("amount") && <button className="btn" onClick={() => setForm(true)}><Icon name="plus" />{t("entry.newTitle")}</button>}
      </div>
      {!d ? <Empty text={t("common.loading")} icon="clock" /> : (
        <>
          {!auto && fields.shows("amount") && <Note kind={d.totals.balanced ? "ok" : "warn"}>{t("journal.note", { debit: money(d.totals.debit), credit: money(d.totals.credit) })} · {d.totals.balanced ? t("common.balanced") : t("journal.unbalanced")}</Note>}
          {/* automatic: «بناءً على» = the step that made it, then the memo when it isn't hidden (M-09) */}
          <Table head={[t("journal.entry"), t("common.date"), t("journal.type"), ...(auto ? [t("journal.reason")] : fields.shows("memo") ? [t("common.memo")] : []), ...(fields.shows("amount") ? [t("common.amount")] : []), t("journal.by"), ...(auto ? [t("journal.reviewed")] : [])]} empty={t("journal.empty")} onRow={(i) => setOpen(d.items[i]!.id)}
            rows={d.items.map((e) => [<b key="n" className="mono">{e.no}</b>, e.date.slice(0, 10), serverText(e.nature), ...(auto ? [serverText([e.reason ?? "", fields.shows("memo") ? e.memo : ""].filter(Boolean).join(" · "))] : fields.shows("memo") ? [serverText(e.memo)] : []), ...(fields.shows("amount") ? [money(e.debit)] : []), e.by,
              ...(auto ? [<Reviewed key="r" e={e} />] : [])])} />
          {d.total > PAGE && (
            <div className="row">
              <button className="btn ghost sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>{t("common.prev")}</button>
              <span className="hint">{t("common.pageOf", { page: String(page), pages: String(Math.ceil(d.total / PAGE)) })}</span>
              <button className="btn ghost sm" disabled={page * PAGE >= d.total} onClick={() => setPage(page + 1)}>{t("common.next")}</button>
            </div>
          )}
        </>
      )}
      {form && <EntryForm onClose={() => setForm(false)} onSaved={(s) => { setForm(false); setSaved(s); }} />}
      {saved && <EntryModal id={saved.entry.id} effect={saved.effect} onClose={() => setSaved(null)} />}
      {open && <EntryModal id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

/** The months and their status; «اقفل الشهر» / «اقفل الربع» for finance «approve» (demo closeMonth / closeQuarter). */
function Periods() {
  const t = useTranslations("finance");
  const { can, part } = useMe();
  const run = useAction();
  const ask = useConfirm();
  const refresh = useRefreshFinance();
  const q = useQuery({ queryKey: ["finance", "periods"], queryFn: () => api.get<PeriodView[]>("/finance/periods") });
  if (!q.data) return null;
  const cur = q.data.at(-1)!;
  // there is no reopening: one click must not lock the month for everyone
  const close = async (kind: "month" | "quarter") => (await ask({ verb: "close", text: t(kind === "month" ? "journal.closeMonthConfirm" : "journal.closeQuarterConfirm", { label: serverText(cur.label) }) })) && run(async () => { await api.post("/finance/periods/close", { kind }); await refresh(); }, kind === "month" ? t("journal.monthClosed", { label: serverText(cur.label) }) : t("journal.quarterClosed"));
  return (
    <div className="row">
      {q.data.map((p) => <Chip key={p.month} tone={p.status === "open" ? "warn" : "ok"}>{serverText(p.label)} · {serverText(p.statusLabel)}</Chip>)}
      <span className="spacer" />
      {can("finance", "approve") && part("finance", "btnPost") && cur.status === "open" && <>
        <button className="btn ghost sm" onClick={() => void close("month")}><Icon name="lock" />{t("journal.closeMonth")}</button>
        <button className="btn ghost sm" onClick={() => void close("quarter")}><Icon name="lock" />{t("journal.closeQuarter")}</button>
      </>}
    </div>
  );
}

/**
 * «إقفال السنة» (client 29/11): each past year's result and its close into «أرباح مرحلة» (33). Closing doesn't lock
 * the year; an edit afterwards shows «اتعدّلت بعد الإقفال» and the year can be closed again.
 */
function Years() {
  const t = useTranslations("finance.years");
  const { can, part } = useMe();
  const run = useAction();
  const ask = useConfirm();
  const refresh = useRefreshFinance();
  const q = useQuery({ queryKey: ["finance", "years"], queryFn: () => api.get<YearCloseView[]>("/finance/years") });
  if (!q.data?.length) return null;
  const close = async (y: YearCloseView) => (await ask({ verb: "close", text: t("confirm", { year: y.year, net: money(y.net) }) })) && run(async () => { await api.post("/finance/years/close", { year: y.year }); await refresh(); }, t("done", { year: y.year }));
  return (
    <div className="row">
      {q.data.map((y) => (
        <span key={y.year} className="row">
          <Chip tone={y.status === "closed" ? "ok" : y.status === "stale" ? "bad" : "warn"}>{y.year} · {t(y.status)} · {money(y.net)}</Chip>
          {can("finance", "approve") && part("finance", "btnPost") && y.status !== "closed" && <button className="btn ghost sm" disabled={run.busy} onClick={() => void close(y)}><Icon name="lock" />{y.status === "stale" ? t("closeAgain") : t("close")}</button>}
        </span>
      ))}
    </div>
  );
}

/** One entry: its lines, «الأثر على شجرة الحسابات» right after saving, printable; a manual one can be edited (43). */
function EntryModal({ id, effect, onClose }: { id: string; effect?: MoveEffect[]; onClose: () => void }) {
  const t = useTranslations("finance");
  const { can, part } = useMe();
  const q = useEntry(id);
  const acct = useAccountLabel(); // client 2/12: each account under its parents, as on the voucher
  const ref = useRef<HTMLDivElement>(null);
  const [edit, setEdit] = useState(false);
  const [after, setAfter] = useState<MoveEffect[] | undefined>(effect);
  const e = q.data;
  if (edit && e) return <EntryForm entry={e} onClose={() => setEdit(false)} onSaved={(s) => { setEdit(false); setAfter(s.effect); }} />;
  return (
    <Modal title={e ? t("journal.entryTitle", { no: e.no }) : t("journal.theEntry")} onClose={onClose}>
      {!e ? <Empty text={t("common.loading")} icon="clock" /> : (
        <>
          <div ref={ref}><div className="pdf">
            <div className="pdf-head"><b>Places · {t("journal.journalEntry")}</b><span className="mono">{e.no}</span></div>
            <p className="hint">{e.date.slice(0, 10)} · {serverText(e.nature)}{e.memo ? ` · ${serverText(e.memo)}` : ""} · {e.by}</p>
            {e.reason && <p className="hint no-print">{t("journal.reason")}: {serverText(e.reason)}</p>}
            <table className="je">
              <thead><tr><th>{t("common.account")}</th><th>{t("common.debit")}</th><th>{t("common.credit")}</th></tr></thead>
              <tbody>
                {e.lines.map((l, i) => <tr key={i}><td>{acct(l)}</td><td className="num">{Number(l.debit) ? money(l.debit) : ""}</td><td className="num">{Number(l.credit) ? money(l.credit) : ""}</td></tr>)}
                <tr><td><b>{t("journal.total")}</b></td><td className="num"><b>{money(e.debit)}</b></td><td className="num"><b>{money(e.credit)}</b></td></tr>
              </tbody>
            </table>
            {after && <>
              <h4 className="mini-h">{t("common.effect")}</h4>
              <table className="je"><thead><tr><th>{t("common.account")}</th><th>{t("common.before")}</th><th>{t("common.after")}</th></tr></thead>
                <tbody>{after.map((x) => <tr key={x.code}><td>{acct(x)}</td><td className="num">{money(x.before)}</td><td className="num"><b>{money(x.after)}</b></td></tr>)}</tbody></table>
            </>}
          </div></div>
          <div className="row end no-print">
            {e.auto && <Reviewed e={e} />}
            {e.source === "manual" && can("finance", "approve") && part("finance", "btnPost") && <button className="btn ghost sm" onClick={() => setEdit(true)}><Icon name="filter" />{t("journal.edit")}</button>}
            <button className="btn ghost sm" onClick={() => printBlock(ref.current)}><Icon name="file" />{t("journal.print")}</button>
          </div>
        </>
      )}
    </Modal>
  );
}

/** «اتراجع» on an automatic entry (client 2/12): a tick for finance «edit», the mark alone for anyone else. */
function Reviewed({ e }: { e: EntryView }) {
  const t = useTranslations("finance.journal");
  const { can, part } = useMe();
  const run = useAction();
  const refresh = useRefreshFinance();
  const mark = e.reviewedBy !== null ? <Chip tone="ok">{t("reviewedBy", { name: e.reviewedBy })}</Chip> : <Chip tone="warn">{t("unreviewed")}</Chip>;
  if (!can("finance", "edit") || !part("finance", "btnReview")) return mark; // client 16/12 (Nancy): a part of its own
  const flip = (reviewed: boolean) => run(async () => { await api.put(`/finance/journal/${e.id}/reviewed`, { reviewed }); await refresh(); }, reviewed ? t("markedReviewed") : t("unmarked"));
  return (
    // the row opens the entry: the tick mustn't
    <span className="row" onClick={(ev) => ev.stopPropagation()}>
      {mark}
      <button className="btn ghost sm" disabled={run.busy} onClick={() => void flip(e.reviewedBy === null)}><Icon name={e.reviewedBy === null ? "check" : "x"} />{e.reviewedBy === null ? t("markReviewed") : t("unmark")}</button>
    </span>
  );
}
