"use client";
/**
 * The demo's building blocks (demo js/ui.js) as React components, with the same class names so app.css styles
 * them as-is: Icon, Chip, Card, Tabs, Table (cards on phones), Field, Note, Empty, Modal (bottom sheet on phones),
 * Tick, Avatar, and a toast.
 */
import { Children, createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { groupMoney, moneyCaret, nextSort, parseMoneyInput, sortOrder, type Action, type ModuleKey, type SortDir } from "@places/domain";
import type { ImportDone, ImportPreview } from "@places/contracts";
import { ICONS, type IconName } from "@places/ui";
import { api } from "@/lib/api";
import { fullDay } from "@/lib/format";
import { useMe } from "@/lib/me";
import { serverText } from "@/lib/server-text";
import { useTranslations } from "next-intl";

export function Icon({ name }: { name: IconName }) {
  return <svg className="i" viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: ICONS[name] }} />;
}

type Tone = "" | "ok" | "warn" | "bad" | "info" | "acc";
export const Chip = ({ tone = "", plain, children }: { tone?: Tone; plain?: boolean; children: ReactNode }) => (
  <span className={`chip ${tone} ${plain ? "plain" : ""}`}>{children}</span>
);

export function Card({ title, icon, sub, extra, children, className = "", id }: { title?: string; icon?: IconName; sub?: string; extra?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  return (
    <section className={`card ${className}`} id={id}>
      {title && (
        <div className="card-head">
          <h3>{icon && <span className="ico"><Icon name={icon} /></span>}<span>{title}{sub && <small>{sub}</small>}</span></h3>
          {extra}
        </div>
      )}
      {children}
    </section>
  );
}

export function Tabs<K extends string>({ items, value, onChange }: { items: [K, string, (number | undefined)?][]; value: K; onChange: (k: K) => void }) {
  if (items.length < 2) return null; // one tab is a bar with nothing to choose (a salesperson's «كارتي» alone)
  return (
    <div className="tabs" role="tablist">
      {items.map(([k, label, n]) => (
        <button key={k} role="tab" aria-selected={k === value} onClick={() => onChange(k)}>
          {label}{n != null && <> <span className="tab-n">{n}</span></>}
        </button>
      ))}
    </div>
  );
}

/** On phones every row becomes a card; each cell is labelled with its column (data-label, styled by mobile.css). */
/** `onRow` makes rows clickable (the demo opens a record's drawer from its row); `className` goes on the wrapper («has-sheets»). */
/** Optional row checkboxes («حدد»): the ids of the rows in order, the picked ones, and the words for each box. */
export interface TablePick { ids: string[]; picked: string[]; onChange: (ids: string[]) => void; all: string; one: (index: number) => string }

/**
 * 0.15 · a paginated table sorted by the API across every page: each column's sort key (null = not sortable), the
 * current one, and what a header click asks for. Without it the table sorts the rows it has, by what the cells show.
 */
export interface TableSort { keys: (string | null)[]; by?: string | undefined; dir?: SortDir | undefined; onChange: (by: string, dir: SortDir) => void }

/** A header the demo's way (shell.js enhanceTables): click or Enter sorts, the arrow says which way. */
export function SortTh({ label, dir, onSort }: { label: string; dir: SortDir | null | false; onSort: () => void }) {
  if (dir === false) return <th>{label}</th>;
  return (
    <th className="sortable" tabIndex={0} aria-sort={dir === "asc" ? "ascending" : dir === "desc" ? "descending" : "none"}
      onClick={onSort} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSort(); } }}>{label}</th>
  );
}

export function Table({ head, rows, empty, onRow, className = "", pick, sort }: { head: string[]; rows: ReactNode[][]; empty?: string; onRow?: (index: number) => void; className?: string; pick?: TablePick; sort?: TableSort }) {
  const t = useTranslations("ui");
  const on = (id: string) => !!pick?.picked.includes(id);
  const all = !!pick && pick.ids.length > 0 && pick.ids.every(on);
  // toggling this page's rows keeps what was picked on other pages
  const flip = (ids: string[], add: boolean) => pick!.onChange(add ? [...new Set([...pick!.picked, ...ids])] : pick!.picked.filter((x) => !ids.includes(x)));
  // in-page sort: by the text each cell shows (numbers and dates by value, domain sortOrder), read after it renders
  const [local, setLocal] = useState<{ col: number; dir: SortDir } | null>(null);
  const [order, setOrder] = useState<number[] | null>(null);
  const body = useRef<HTMLTableSectionElement>(null);
  useLayoutEffect(() => {
    if (sort || !local || !body.current) { if (order) setOrder(null); return; }
    const texts: string[] = [];
    for (const tr of Array.from(body.current.rows)) {
      const i = Number(tr.dataset.i);
      if (!Number.isNaN(i)) texts[i] = tr.cells[local.col + (pick ? 1 : 0)]?.textContent ?? "";
    }
    const next = sortOrder(Array.from(texts, (x) => x ?? ""), local.dir, new Date());
    if (next.join() !== order?.join()) setOrder(next);
  });
  const shown = order && order.length === rows.length ? order : rows.map((_, i) => i);
  const dirOf = (j: number): SortDir | null | false => {
    if (!head[j]) return false;
    if (!sort) return local?.col === j ? local.dir : null;
    const k = sort.keys[j];
    return k ? (sort.by === k ? sort.dir ?? "asc" : null) : false;
  };
  const onSort = (j: number) => {
    if (!sort) return setLocal(nextSort(local, j));
    const k = sort.keys[j]!, next = nextSort(sort.by ? { col: sort.by, dir: sort.dir ?? "asc" } : null, k);
    sort.onChange(next.col, next.dir);
  };
  return (
    <div className={`tbl-wrap ${className}`}>
      <table className="cardable">
        <thead><tr>
          {pick && <th className="pick"><input type="checkbox" checked={all} aria-label={pick.all} onChange={(e) => flip(pick.ids, e.target.checked)} /></th>}
          {head.map((h, j) => <SortTh key={`${j}:${h}`} label={h} dir={rows.length > 1 || sort ? dirOf(j) : false} onSort={() => onSort(j)} />)}
        </tr></thead>
        <tbody ref={body}>
          {rows.length ? shown.map((i) => {
            const r = rows[i]!, id = pick?.ids[i];
            return (
              <tr key={i} data-i={i} className={`${onRow ? "click" : ""} ${id && on(id) ? "selected" : ""}`} onClick={onRow ? () => onRow(i) : undefined}>
                {pick && id && <td className="pick" onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={on(id)} aria-label={pick.one(i)} onChange={(e) => flip([id], e.target.checked)} /></td>}
                {r.map((c, j) => <td key={j} data-label={head[j]}>{c}</td>)}
              </tr>
            );
          })
            : <tr><td colSpan={head.length + (pick ? 1 : 0)}><Empty text={empty ?? t("table.empty")} /></td></tr>}
        </tbody>
      </table>
      {!sort && rows.length > 1 && (
        <div className="tbl-foot">
          {t.rich(local && head[local.col] ? "table.sortedBy" : "table.sortHint", { n: rows.length, col: head[local?.col ?? 0] ?? "", b: (c) => <span className="num">{c}</span> })}
        </div>
      )}
    </div>
  );
}

export const Field = ({ label, req, wide, children }: { label: string; req?: boolean; wide?: boolean; children: ReactNode }) => (
  <label className={`field ${req ? "req" : ""} ${wide ? "wide" : ""}`}><span>{label}</span>{children}</label>
);

export const Note = ({ kind, children }: { kind?: "warn" | "ok"; children: ReactNode }) => (
  <div className={`note ${kind ?? ""}`}><Icon name={kind === "warn" ? "alert" : kind === "ok" ? "check" : "info"} /><span className="spacer">{children}</span></div>
);

/** The demo's U.empty(text, icon): «sparkle» unless the screen picks one (a timeline's is «clock»). */
export const Empty = ({ text, icon = "list" }: { text: string; icon?: IconName }) => <div className="empty"><Icon name={icon} /><p>{text}</p></div>;

/** A checkbox in the demo's style (the permission matrix, the notification rules). */
export const Tick = ({ checked, disabled, onChange, label }: { checked: boolean; disabled?: boolean; onChange?: (v: boolean) => void; label: string }) => (
  <label className="tick"><input type="checkbox" checked={checked} disabled={disabled} aria-label={label} onChange={(e) => onChange?.(e.target.checked)} /><span /></label>
);

/** Shades of the brand ink only: a rainbow of avatars down a list was decoration (client, 17 Nov); the initial tells people apart. */
const AV = ["#111111", "#2b2b2b", "#3d3d3d", "#525252", "#666666"];
/** `photo` (client 14/12): the person's own photo, when they set one; otherwise the first letter on a colour. */
export function Avatar({ id, name, sm, photo }: { id: string; name: string; sm?: boolean; photo?: string | null }) {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  if (photo) return <span className={`avatar ${sm ? "sm" : ""}`} style={{ overflow: "hidden", padding: 0 }} aria-hidden="true"><img src={photo} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} /></span>;
  return <span className={`avatar ${sm ? "sm" : ""}`} style={{ background: AV[h % AV.length] }} aria-hidden="true">{name.replace(/^(د\.|م\.|أ\.)\s*/, "").charAt(0)}</span>;
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const t = useTranslations("ui");
  const ref = useRef<HTMLDivElement>(null);
  const leave = useLeaveGuard(onClose);
  // once, when it opens: the first field (not the ✕ in the header, which comes first in the markup)
  useEffect(() => {
    const first = ref.current?.querySelector<HTMLElement>(".modal-body input, .modal-body select, .modal-body textarea, .modal-body [data-autofocus]") ?? ref.current?.querySelector<HTMLElement>("button");
    first?.focus();
  }, []);
  useEffect(() => {
    // only the top one: Esc on a «متأكد؟» over a form closes the question, not the form under it
    const esc = (e: KeyboardEvent) => e.key === "Escape" && [...document.querySelectorAll(".modal-wrap")].at(-1) === ref.current?.parentElement && void leave.close();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [leave]);
  // Rendered on <body>: the design-2 entrance animation (transform, fill «both») turns the page's top-level cards into
  // the containing block of anything position:fixed inside them, which trapped a modal opened from a card in that card.
  return createPortal(
    <div className="modal-wrap" onMouseDown={(e) => e.target === e.currentTarget && void leave.close()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="modal-head"><h2>{title}</h2><button className="icon-btn" onClick={() => void leave.close()} aria-label={t("close")}>✕</button></div>
        <div className="modal-body" {...leave.watch}>{children}</div>
      </div>
    </div>,
    document.body,
  );
}

/**
 * client 2/12 «فورم فيه كلام متكتب ميتقفلش بالغلط»: typing in a form inside a modal or drawer marks it; an outside click,
 * Esc or ✕ then asks «هتخرج من غير ما تحفظ؟» first. Sending (or resetting) the form clears it. Only fields inside a
 * <form>: a field that saves by itself (a date picked, a filter) isn't unsaved work.
 */
export function useLeaveGuard(onClose: () => void) {
  const ask = useConfirm();
  const dirty = useRef(false);
  const close = useCallback(async () => {
    if (dirty.current && !(await ask({ verb: "leave" }))) return;
    dirty.current = false;
    onClose();
  }, [ask, onClose]);
  const watch = useMemo(() => ({
    onInput: (e: FormEvent) => { if ((e.target as HTMLElement).closest?.("form")) dirty.current = true; },
    onSubmit: () => { dirty.current = false; },
    onReset: () => { dirty.current = false; },
  }), []);
  return useMemo(() => ({ close, watch }), [close, watch]);
}

type ToastTone = "ok" | "bad";
const ToastCtx = createContext<(text: string, tone?: ToastTone) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<{ text: string; tone: ToastTone } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const show = useCallback((text: string, tone: ToastTone = "ok") => {
    setMsg({ text: serverText(text), tone }); // a server message in the reader's language
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setMsg(null), 3200);
  }, []);
  // alert for errors so a screen reader reads them at once (#210)
  return <ToastCtx.Provider value={show}>{children}<div className={`toast ${msg?.tone ?? ""}`} role={msg?.tone === "bad" ? "alert" : "status"} hidden={!msg}>{msg?.text}</div></ToastCtx.Provider>;
}

/** What the «أيوه» button says; each has its own generic sentence (ui.confirm.text) when the caller gives none. */
export type ConfirmVerb = "delete" | "archive" | "disable" | "reject" | "approve" | "cancel" | "close" | "end" | "apply" | "reset" | "remove" | "continue" | "start" | "send" | "leave";
type ConfirmAsk = { verb: ConfirmVerb; what?: string | undefined; text?: string | undefined };
type Pending = ConfirmAsk & { resolve: (yes: boolean) => void };
// outside the provider (a test rendering one component) the browser's own box still asks
const ConfirmCtx = createContext<(a: ConfirmAsk) => Promise<boolean>>(async (a) => window.confirm(a.text ?? a.what ?? ""));
/**
 * «أي حاجة ممكن أدوس عليها بالغلط وتروح — تطلعلي رسالة تأكيد أيوه / لأ» (client 2/12): `if (!(await ask({ verb: "delete",
 * what: name }))) return;` before every delete, archive, disable, bulk change and irreversible decision. Esc / ✕ / outside = لأ.
 */
export const useConfirm = () => useContext(ConfirmCtx);
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const t = useTranslations("ui.confirm");
  const [ask, setAsk] = useState<Pending | null>(null);
  const open = useCallback((a: ConfirmAsk) => new Promise<boolean>((resolve) => setAsk({ ...a, resolve })), []);
  const answer = (yes: boolean) => { ask?.resolve(yes); setAsk(null); };
  return <ConfirmCtx.Provider value={open}>{children}
    {ask && <Modal title={t("title")} onClose={() => answer(false)}>
      <p>{ask.text ?? t(`text.${ask.verb}`, { what: ask.what ? `«${ask.what}»` : t("this") })}</p>
      <div className="row end"><button type="button" className="btn ghost" data-autofocus onClick={() => answer(false)}>{t("no")}</button><button type="button" className="btn danger" onClick={() => answer(true)}>{t(`yes.${ask.verb}`)}</button></div>
    </Modal>}
  </ConfirmCtx.Provider>;
}

/**
 * For <form onSubmit>. React 19's <form action> clears every uncontrolled field once the action returns —
 * even when we caught an error and showed it — so a refused form came back empty. This keeps what was typed.
 */
export const onFormSubmit = (fn: (data: FormData) => unknown) => async (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  const form = e.currentTarget;
  // a double click (or Enter twice) sends once: the form takes no second submit until the first one answered
  if (busyForms.has(form)) return;
  busyForms.add(form);
  try { await fn(new FormData(form)); } finally { busyForms.delete(form); }
};
const busyForms = new WeakSet<HTMLFormElement>();

/**
 * Runs a change: the API's error (or anything thrown) shows as a toast, `ok` shows when it worked. A second call while
 * one is still running is ignored (a double click never sends twice); `run.busy` is there to disable the button.
 * `queue`: for inline saves (a cell, a row's field) every call counts — each waits for the one before instead of being
 * dropped, so a second cell edited while the first still saves isn't lost.
 */
export function useAction({ queue = false }: { queue?: boolean } = {}) {
  const toast = useToast();
  const t = useTranslations("ui");
  const running = useRef(false);
  const chain = useRef<Promise<void>>(Promise.resolve());
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (fn: () => Promise<unknown>, ok?: string): Promise<void> => {
    const go = async () => {
      setBusy(true);
      try { await fn(); if (ok) toast(ok); }
      catch (e) { toast(e instanceof Error ? e.message : t("error"), "bad"); }
      finally { setBusy(false); }
    };
    if (queue) return (chain.current = chain.current.then(go));
    if (running.current) return;
    running.current = true;
    try { await go(); } finally { running.current = false; }
  }, [toast, t, queue]);
  return useMemo(() => Object.assign((fn: () => Promise<unknown>, ok?: string) => run(fn, ok), { busy }), [run, busy]);
}

/**
 * «تصدير Excel» for any table: sends the table's current filters to the module's export endpoint. Shown only to people
 * with the module's `export` permission (the API checks it again).
 */
export function ExportButton({ module, path, query, filename, label }: { module: ModuleKey; path: string; query?: URLSearchParams; filename: string; label?: string }) {
  const t = useTranslations("ui.export");
  const { can } = useMe();
  const run = useAction();
  const [busy, setBusy] = useState(false);
  if (!can(module, "export" as Action)) return null;
  const qs = query ? `?${query}` : "";
  return (
    <button className="btn ghost" disabled={busy} onClick={async () => { setBusy(true); await run(() => api.download(`${path}${qs}`, filename)); setBusy(false); }}>
      <Icon name="upload" />{busy ? t("busy") : label ?? t("label")}
    </button>
  );
}

/**
 * The shared Excel import: upload → preview (first 50 rows) → errors by line and column → «تأكيد». The API reads the
 * file again on confirm and saves nothing if it has errors. `path` serves `/template`, `/preview` and the import itself.
 */
/** `skipErrors` (13.1 old data): rows with errors and duplicates are skipped and counted instead of stopping the import. */
export function ImportDialog<T extends Record<string, unknown>>({ title, path, columns, template, onDone, onClose, skipErrors }: {
  title: string; path: string; columns: [keyof T & string, string][]; template: string; onDone: () => void; onClose: () => void; skipErrors?: boolean;
}) {
  const run = useAction();
  const toast = useToast();
  const t = useTranslations("ui.import");
  const [file, setFile] = useState<File | null>(null);
  const [p, setP] = useState<ImportPreview<T> | null>(null);
  const [busy, setBusy] = useState(false);
  const step = async (fn: () => Promise<void>) => { setBusy(true); await run(fn); setBusy(false); };
  const pick = (f: File | undefined) => { setFile(f ?? null); setP(null); if (f) step(async () => setP(await api.upload<ImportPreview<T>>(`${path}/preview`, f))); };
  const confirm = () => step(async () => {
    const r = await api.upload<ImportDone>(path, file!);
    toast(r.duplicates !== undefined ? t("done", { imported: r.imported, duplicates: r.duplicates, skipped: r.skipped ?? 0 }) : t("imported", { imported: r.imported }));
    onDone();
  });
  return (
    <Modal title={title} onClose={onClose}>
      <div className="row">
        {/* the browser's own file field would say «Choose File» in English: an Arabic button opens it instead */}
        <label className="btn ghost">
          <Icon name="upload" />{file ? file.name : t("pick")}
          <input type="file" hidden accept=".xlsx,.csv" aria-label={t("fileLabel")} onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
        <button type="button" className="btn ghost sm" onClick={() => run(() => api.download(`${path}/template`, template))}><Icon name="file" />{t("template")}</button>
      </div>
      <p className="hint">{t("columns", { columns: columns.map(([, h]) => h).join(t("columnSep")) })}</p>
      {busy && !p && <p className="hint">{t("reading")}</p>}
      {p && <>
        <div className="row"><Chip plain>{t("rows", { count: p.total })}</Chip><Chip tone="ok">{t(skipErrors ? "new" : "valid", { count: p.valid })}</Chip>{p.duplicates !== undefined && <Chip tone="warn">{t("duplicates", { count: p.duplicates })}</Chip>}{p.errors.length > 0 && <Chip tone="bad">{t("errors", { count: p.errors.length })}</Chip>}</div>
        {p.errors.length > 0 && <>
          <Note kind="warn">{skipErrors ? t("skipNote") : t("fixNote")}</Note>
          <Table head={[t("place"), t("column"), t("problem")]} rows={p.errors.slice(0, 100).map((e) => [t("line", { line: e.line }), e.column || "—", serverText(e.message)])} />
        </>}
        {p.sample.length > 0 && <Table head={columns.map(([, h]) => h)} rows={p.sample.map((r) => columns.map(([k]) => String(r[k] ?? "")))} />}
        {p.valid > p.sample.length && <p className="hint">{t("shown", { shown: p.sample.length, valid: p.valid })}</p>}
      </>}
      <div className="row end">
        <button type="button" className="btn ghost" onClick={onClose}>{t("cancel")}</button>
        <button type="button" className="btn" disabled={!p || busy || (!skipErrors && p.errors.length > 0) || p.valid === 0} onClick={confirm}>{busy && p ? t("saving") : p?.valid && (skipErrors || !p.errors.length) ? t("confirmRows", { count: p.valid }) : t("confirm")}</button>
      </div>
    </Modal>
  );
}

/**
 * A date field that reads «17 نوفمبر 2026»: the browser's own field shows the day in its language's order
 * («11/17/2026»), which an Egyptian reads as 11 October. The native picker and typing stay (shown while focused).
 */
export function DateInput(p: Omit<ComponentProps<"input">, "type">) {
  const t = useTranslations("ui");
  const [own, setOwn] = useState(String(p.defaultValue ?? ""));
  const v = String(p.value ?? own);
  return <input {...p} type="date" data-day={/^\d{4}-\d{2}-\d{2}$/.test(v) ? fullDay(v) : t("pickDate")} onChange={(e) => { setOwn(e.target.value); p.onChange?.(e); }} />;
}

type MoneyInputProps = Omit<ComponentProps<"input">, "type" | "value" | "defaultValue" | "onChange" | "onBlur" | "pattern" | "inputMode"> & {
  value?: string; defaultValue?: string | number | null; onChange?: (raw: string) => void; onBlur?: (raw: string) => void;
};
/**
 * Client 2/12: every money field groups its digits while typing («1,100,000»), Arabic-Indic digits included; the form
 * (`name`, through a hidden input) and `onChange` get the plain decimal string the API expects («1100000.50»).
 */
export function MoneyInput({ name, value, defaultValue, onChange, onBlur, disabled, ...p }: MoneyInputProps) {
  const [own, setOwn] = useState(() => parseMoneyInput(String(defaultValue ?? "")));
  const raw = value ?? own;
  const ref = useRef<HTMLInputElement>(null);
  const caret = useRef<number | null>(null);
  // form.reset() (e.g. after a collection is saved) must empty it too: it keeps its own value, which reset alone can't touch
  useEffect(() => {
    const f = ref.current?.form;
    if (!f) return;
    const reset = () => setOwn(parseMoneyInput(String(defaultValue ?? "")));
    f.addEventListener("reset", reset);
    return () => f.removeEventListener("reset", reset);
  }, [defaultValue]);
  useLayoutEffect(() => {
    if (caret.current == null || ref.current !== document.activeElement) return;
    ref.current?.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  });
  return <>
    <input {...p} ref={ref} disabled={disabled} dir="ltr" inputMode="decimal" autoComplete="off" value={groupMoney(raw)}
      onChange={(e) => {
        const typed = e.target.value, next = parseMoneyInput(typed);
        caret.current = moneyCaret(groupMoney(next), parseMoneyInput(typed.slice(0, e.target.selectionStart ?? typed.length)).length);
        if (value === undefined) setOwn(next);
        onChange?.(next);
      }}
      onBlur={() => onBlur?.(raw)} />
    {name && <input type="hidden" name={name} value={raw} disabled={disabled} />}
  </>;
}

/** «⋯ أكتر»: the page's secondary actions under one button, so its main one stands alone. Closes after a choice. */
export function More({ children }: { children: ReactNode }) {
  const t = useTranslations("ui");
  const ref = useRef<HTMLDetailsElement>(null);
  // closes on a press outside it (or Esc) — not on blur: Safari doesn't focus a clicked button, so a blur came on
  // mousedown with nothing focused and closed the menu before the click reached its item (client 10/12: «ولا أوبشن شغال»)
  useEffect(() => {
    const out = (e: PointerEvent) => { const d = ref.current; if (d?.open && !d.contains(e.target as Node)) d.open = false; };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && ref.current?.open) ref.current.open = false; };
    document.addEventListener("pointerdown", out);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", out); document.removeEventListener("keydown", esc); };
  }, []);
  const kids = Children.toArray(children);
  if (!kids.length) return null;
  return (
    <details className="more" ref={ref}>
      <summary className="btn ghost">⋯ {t("more")}</summary>
      <div className="more-menu" onClick={(e) => { e.currentTarget.parentElement!.removeAttribute("open"); }}>{kids}</div>
    </details>
  );
}
