"use client";
import { useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { useQuery } from "@tanstack/react-query";
import type { DealCollected, DealCollection, DealSheetRow, DealTcr, DealTlTiers } from "@places/contracts";
import { DEAL_TYPES, NO_DEDUCTIONS, collectionSplit, fromDecimal, localDate, toDecimal, unitName } from "@places/domain";
import { Drawer, Stepper } from "@/components/blocks";
import { NewClaim } from "@/components/new-claim";
import { DateInput, Chip, Field, Icon, Modal, Note, onFormSubmit, useAction, useConfirm, MoneyInput } from "@/components/ui";
import { api } from "@/lib/api";
import { day, money, num } from "@/lib/format";
import { useFields, useMe } from "@/lib/me";
import { serverText } from "@/lib/server-text";
import { LANES, ST_TONE, live, monthOf, names, sellerNames, onSheet, useAchievements, useCashAccounts, useClaimsAll, useCollectForm, useDeal, useRefreshDeals } from "./use-deals";
import { useRecent } from "@/lib/quick";

const Head = ({ icon, title, sub, extra }: { icon: "users" | "check" | "file" | "wallet" | "x"; title: string; sub?: string; extra?: ReactNode }) => (
  <div className="card-head"><h3><span className="ico"><Icon name={icon} /></span><span>{title}{sub && <small>{sub}</small>}</span></h3>{extra}</div>
);

const bold = (ch: ReactNode) => <b>{ch}</b>;

/** M-09 field permissions: a hidden field has no input; a read-only one is shown locked (the API keeps it either way). */
function useOnly() {
  const fields = useFields("deals");
  const only = (key: string, node: ReactNode): ReactNode =>
    !fields.shows(key) ? null : fields.edits(key) ? node : <fieldset key={key} className="field-lock" disabled>{node}</fieldset>;
  return { fields, only };
}

/**
 * The demo's deal drawer (deals.js `dealDrawer`): the deal, its split, the review, the note, claims, collections, cancelling.
 * Client 16/12 (Nancy): its sections and buttons are parts of «deals» (PARTS), on top of the actions they ride on — also
 * the ones riding on finance or inventory (their own endpoints check the action; the screen follows the part too).
 */
export function DealDrawer({ d, onClose }: { d: DealSheetRow; onClose: () => void }) {
  const t = useTranslations("deals.drawer");
  const td = useTranslations("deals");
  const { can, part } = useMe();
  const notes = part("deals", "drawerNotes"), showCollections = part("deals", "drawerCollections"), showTcrs = part("deals", "drawerTcr");
  const { fields, only } = useOnly();
  const detail = useDeal(d.id).data;
  useRecent("deal", d.id, `${d.code} · ${d.company}`); // 0.14
  const mine = useAchievements().data?.mine; // the caller's employee id: their own line on a TCR
  const run = useAction();
  const ask = useConfirm();
  const refresh = useRefreshDeals();
  const post = (path: string, body: unknown, ok: string, method: "post" | "put" = "post") => run(async () => { await api[method](`/deals/${d.id}/${path}`, body); await refresh(); }, ok);
  const sellerWait = d.sellers.some((s) => !s.approved);
  const [editing, setEditing] = useState<DealTcr | null>(null);
  const fromSide = (side: "owner" | "client") => (side === "owner" ? td("fromOwner") : td("fromClient"));
  const lastRest = detail?.collections.at(-1)?.rest ? detail.collections.at(-1) : undefined;
  const approveSeller = can("inventory", "approve") && part("deals", "btnApproveSeller") && <button className="btn sm" onClick={() => void post("seller", {}, t("sellerAdded"))}><Icon name="check" />{t("approveSeller")}</button>;
  const collects = live(d.status) && d.status !== "Fully Collected" && fields.edits("collected") && can("finance", "create") && part("deals", "btnCollect");
  const editsCollection = onSheet(d.status) && can("finance", "edit") && fields.edits("collected") && fields.shows("payments") && part("deals", "btnEditCollection");
  /** One TCR line: its PDF, «وقّع» for his own line, «تعديل» for Finance. */
  const tcrLine = (x: DealTcr) => {
    const left = x.signatures.filter((s) => !s.signedAt).length;
    const mineOpen = x.signatures.some((s) => s.id === mine && !s.signedAt);
    return (
      <div key={x.id} className="line-item sub-item">
        <span>
          <b className="mono">{x.code}</b>
          {x.employee ? <> · {x.employee.name}{x.share != null && <> · {t("tcrLine", { share: money(x.share), pct: String(x.pct ?? 0), commission: money(x.commission ?? "0") })}</>}</>
            : <span className="sub">{x.signatures.map((s) => `${s.name} ${s.signedAt ? "✓" : t("notSigned")}`).join(" · ")}</span>}
        </span>
        <span className="row">
          {left ? <Chip tone="warn">{t("waitingSigs", { count: String(left) })}</Chip> : <Chip tone="ok">{t("signed")}</Chip>}
          <a className="btn ghost sm" href={`/api/v1/deals/${d.id}/tcrs/${x.id}/pdf`} target="_blank" rel="noreferrer"><Icon name="file" />TCR</a>
          {mineOpen && d.status !== "Cancelled" && <button className="btn sm" onClick={() => void post(`tcrs/${x.id}/sign`, {}, t("signedToast", { code: x.code }))}>{t("sign")}</button>}
          {editsCollection && <button className="btn ghost sm" title={t("editTitle")} onClick={() => setEditing(x)}>{t("edit")}</button>}
        </span>
        {x.edited && <span className="sub hint" style={{ flexBasis: "100%" }}>{t("edited", { from: money(x.edited.from), to: money(x.amount), reason: x.edited.reason })}</span>}
      </div>
    );
  };
  // [label, value, field (none = always shown)]: a hidden field's row is left out (M-09)
  const kv = ([
    [t("kv.company"), d.company], [t("kv.unit"), <span key="u">{unitName({ code: d.unitCode, project: fields.shows("location") ? d.location : "", space: fields.shows("space") ? d.space : 0 })}</span>], [t("kv.space"), td("sqm", { space: num(d.space) }), "space"],
    [t("kv.type"), d.type, "type"], ["Buyer", names(d.buyers)], ["Seller", sellerNames(d)], [t("kv.source"), serverText(d.source), "source"],
    [t("kv.commOwner"), money(d.commissionOwner), "commissionOwner"], [t("kv.commClient"), money(d.commissionClient), "commissionClient"],
    [t("kv.collected"), `${money(d.collectedOwner)} / ${money(d.collectedClient)}`, "collected"], [t("kv.net"), money(d.collected), "collected"],
    [t("kv.remaining"), money(d.remaining), "remaining"], [t("kv.firstPaid"), monthOf(d.firstPaidAt)], ["deal date", day(d.closedAt)],
  ] as [string, ReactNode, string?][]).filter(([, , k]) => !k || fields.shows(k));
  return (
    <Drawer title={d.company} sub={`${d.code} · Done Deal`} onClose={onClose}
      chips={<><Chip tone={ST_TONE[d.status]}>{d.status}</Chip>{d.offTarget && <Chip tone="warn">{td("offTarget")}</Chip>}</>}>
      {/* «الملاحظات والتنبيهات» (a part): the Alarm, the cancelling, the waiting Seller, the note, the missing %, the refusal */}
      {notes && (d.fromTakenBack ? <Note kind="warn">{t.rich("alarmTakenBack", { b: bold })}</Note> : d.offTarget && <Note kind="warn">{t.rich("alarm", { b: bold })}</Note>)}
      {notes && d.status === "Cancelled" && <Note kind="warn">{t.rich("cancelledNote", { b: bold })}</Note>}
      {sellerWait && (notes
        ? <Note kind="warn">{t.rich("sellerWait", { b: bold, names: names(d.sellers.filter((s) => !s.approved)), unit: unitName({ code: d.unitCode, project: fields.shows("location") ? d.location : "", space: 0 }) })} {approveSeller}</Note>
        : approveSeller && <div className="row end">{approveSeller}</div>)}
      <Stepper stages={LANES} current={d.status === "Rejected" ? "Pending Review" : d.status} />
      <dl className="kv">{kv.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {notes && fields.shows("note") && d.note && <Note><b>note:</b> {d.note}</Note>}
      {/* client 2/12: a salesperson with no commission % set shows 0% on his TCR — finance sees who, and where to set it */}
      {notes && !!detail?.noPct.length && <Note kind="warn">{t("noPct", { names: detail.noPct.map((p) => p.name).join("، ") })}</Note>}
      {fields.shows("shares") && <section className="card flat">
        <Head icon="users" title={t("split")} sub={t("splitSub")} />
        {d.shares.length ? d.shares.map((x) => (
          <div key={x.salesId} className="line-item"><span>{x.name} · {x.side === "buyer" ? "Buyer" : "Seller"} · {t("shareLine", { share: money(x.share), pct: String(x.schemePercent) })}</span><b className="num">{money(x.commission)}</b></div>
        )) : <p className="hint">{t("splitStarts")}</p>}
        {sellerWait && <p className="hint">{t("sellerHalf")}</p>}
      </section>}
      {notes && d.status === "Rejected" && detail?.reviewNote && <Note kind="warn">{t("rejectReason", { reason: detail.reviewNote })}</Note>}
      {d.status === "Pending Review" && (can("deals", "approve") && part("deals", "btnReview") ? <Review d={d} post={post} busy={run.busy} /> : notes && <Note>{t("waitingReview")}</Note>)}
      {live(d.status) && fields.shows("note") && (can("deals", "approve") || can("finance", "edit")) && part("deals", "btnNote") && (
        <form className="card flat" onSubmit={onFormSubmit((f) => post("note", { note: String(f.get("note") ?? "") }, t("noteForm.saved"), "put"))}>
          <Head icon="file" title={t("noteForm.title")} sub={t("noteForm.sub")} />
          {only("note", <Field label={t("noteForm.note")} wide><textarea name="note" rows={2} defaultValue={d.note ?? ""} placeholder={t("noteForm.notePh")} /></Field>)}
          <div className="row end"><button className="btn ghost sm">{t("noteForm.save")}</button></div>
        </form>
      )}
      <Claims d={d} list={showTcrs} asks={part("deals", "btnClaim")} />
      {/* «سجل التحصيل» and «الـ TCR» are two parts: without the history, his TCR lines stand alone; «تسجيل تحصيل» a third */}
      {(showCollections || (showTcrs && !!detail?.tcrs.length) || collects) && <section className="card flat">
        <Head icon="wallet" title={t("collection")} extra={d.status === "Fully Collected" ? <Chip tone="ok">{t("fullyCollected")}</Chip> : undefined} />
        {showCollections && d.status === "Partially Collected" && lastRest && <Note>{t("restNote", { amount: money(lastRest.rest!), date: day(lastRest.restDueOn) })}</Note>}
        {!showCollections ? showTcrs && detail?.tcrs.map(tcrLine) : detail?.collections.length ? detail.collections.map((c) => (
          <div key={c.id} className="collection">
            <div className="line-item">
              <span>
                {day(c.date)} · {fromSide(c.side)}{fields.shows("payments") && <> · <b className="num">{money(c.amount)}</b></>}
                {c.money && <span className="sub"><DeductionsLine m={c.money} /></span>}
                {c.invoice && <span className="sub">{t(`invoiceBy.${c.invoice}`)}</span>}
                {c.closes && <span className="sub">{t("closedHere")}</span>}
              </span>
            </div>
            {showTcrs && detail.tcrs.filter((x) => x.paymentId === c.id).map(tcrLine)}
          </div>
        )) : d.payments.length ? d.payments.map((p, i) => (
          <div key={i} className="line-item"><span>{day(p.at)} · {fromSide(p.side)}</span>{fields.shows("payments") && <b className="num">{money(p.amount)}</b>}</div>
        )) : <p className="hint">{t("noCollection")}</p>}
        {collects && <Collect d={d} onDone={refresh} />}
      </section>}
      {editing && <EditCollection dealId={d.id} tcr={editing} onClose={() => setEditing(null)} onDone={refresh} />}
      {live(d.status) && can("deals", "delete") && part("deals", "btnCancel") && (
        <form className="card flat" onSubmit={onFormSubmit(async (f) => (await ask({ verb: "cancel", text: t("cancelConfirm", { code: d.code }) })) && post("cancel", { reason: String(f.get("reason") ?? "") }, t("cancelled")))}>
          <Head icon="x" title={t("cancel")} />
          <div className="row"><input name="reason" required placeholder={t("cancelReason")} aria-label={t("cancelReason")} /><button className="btn danger">{t("cancel")}</button></div>
        </form>
      )}
    </Drawer>
  );
}

/** Q9: the Office Manager may correct any field before approving; a rejection needs its reason. */
function Review({ d, post, busy }: { d: DealSheetRow; post: (path: string, body: unknown, ok: string) => Promise<void>; busy: boolean }) {
  const t = useTranslations("deals.review");
  const sales = useAchievements().data?.rows ?? [];
  const { only } = useOnly();
  const ref = useRef<HTMLFormElement>(null);
  const ask = useConfirm();
  const [buyers, setBuyers] = useState(d.buyers.map((b) => b.id));
  // client 14/12: she decides whether it counts in the target — an Alarm deal (Taken back, or closed too soon) starts «no»
  const [inTarget, setInTarget] = useState(!d.offTarget);
  const people = new Map([...d.buyers.map((b) => [b.id, b.name] as const), ...sales.map((s) => [s.employeeId, s.name] as const)]);
  const send = async (v: "approve" | "reject") => {
    if (!(await ask({ verb: v, what: d.code }))) return;
    const f = new FormData(ref.current!);
    if (v === "reject") return post("review", { decision: "reject", reason: String(f.get("reason") ?? "") }, t("rejected"));
    // a field she may not change has no (or a locked) input: it isn't sent, and the API keeps it
    const sent = (k: string) => (f.get(k) == null ? {} : { [k]: k === "space" ? Number(f.get(k)) : f.get(k) });
    return post("review", {
      decision: "approve", inTarget, ...sent("space"), ...sent("type"), ...sent("location"), ...sent("commissionOwner"), ...sent("commissionClient"), ...(buyers.length ? { buyers } : {}),
    }, t("approved"));
  };
  return (
    <form className="card flat" ref={ref} onSubmit={(e) => e.preventDefault()}>
      <Head icon="check" title={t("title")} sub={t("sub")} />
      <div className="grid">
        {only("space", <Field label={t("space")}><input name="space" type="number" min="1" defaultValue={d.space} /></Field>)}
        {only("type", <Field label={t("type")}><select name="type" defaultValue={d.type}>{DEAL_TYPES.map((x) => <option key={x} value={x}>{x}</option>)}</select></Field>)}
        {only("location", <Field label={t("location")}><input name="location" defaultValue={d.location} /></Field>)}
        {only("commissionOwner", <Field label={t("commOwner")}><MoneyInput name="commissionOwner" defaultValue={d.commissionOwner} /></Field>)}
        {only("commissionClient", <Field label={t("commClient")}><MoneyInput name="commissionClient" defaultValue={d.commissionClient} /></Field>)}
        <Field label={t("inTarget")} wide>
          <div className="seg" role="group">
            <button type="button" aria-pressed={inTarget} onClick={() => setInTarget(true)}>{t("inTargetYes")}</button>
            <button type="button" aria-pressed={!inTarget} onClick={() => setInTarget(false)}>{t("inTargetNo")}</button>
          </div>
          {(d.offTarget || d.fromTakenBack) && <small className="hint">{d.fromTakenBack ? t("inTargetTakenBack") : t("inTargetSoon")}</small>}
        </Field>
        <Field label={t("buyers")} wide>
          <div className="tag-picker">
            <select value="" onChange={(e) => e.target.value && setBuyers([...buyers, e.target.value])} aria-label={t("buyersPick")}>
              <option value="">{t("buyersPick")}</option>
              {[...people].filter(([id]) => !buyers.includes(id)).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
            {buyers.length > 0 && (
              <div className="row wrap">
                {buyers.map((id) => {
                  const name = people.get(id) ?? "";
                  return <span key={id} className="chip acc tag-chip">{name}<button type="button" onClick={() => setBuyers(buyers.filter((x) => x !== id))} aria-label={t("buyersRemove", { name })}><Icon name="x" /></button></span>;
                })}
              </div>
            )}
          </div>
        </Field>
      </div>
      <div className="row">
        <input name="reason" placeholder={t("reasonPh")} aria-label={t("reason")} />
        <button type="button" className="btn danger" disabled={busy} onClick={() => void send("reject")}>{t("reject")}</button>
        <button type="button" className="btn" disabled={busy} onClick={() => void send("approve")}>{t("approve")}</button>
      </div>
    </form>
  );
}

/** 5.15 «تعديل يدوي» (demo deals.js payEdit): Finance corrects a collection / TCR with a reason; the audit keeps both amounts. */
function EditCollection({ dealId, tcr, onClose, onDone }: { dealId: string; tcr: DealTcr; onClose: () => void; onDone: () => Promise<unknown> }) {
  const t = useTranslations("deals.editCollection");
  const run = useAction();
  const send = onFormSubmit((f) => run(async () => {
    await api.put(`/deals/${dealId}/tcrs/${tcr.id}`, { amount: String(f.get("amount") ?? "").trim(), reason: String(f.get("reason") ?? "").trim() });
    await onDone();
    onClose();
  }, t("saved")));
  return (
    <Modal title={t("title", { code: tcr.code })} onClose={onClose}>
      <form className="grid" onSubmit={send}>
        <Note>{t("note")}</Note>
        <Field label={t("amount")} req wide><MoneyInput name="amount" required defaultValue={tcr.amount} /></Field>
        <Field label={t("reason")} req wide><input name="reason" required placeholder={t("reasonPh")} /></Field>
        <div className="row end wide"><button className="btn">{t("save")}</button></div>
      </form>
    </Modal>
  );
}

/** «الصافي … · ضريبة … · …»: what was taken off a collection, the parts that aren't zero (finance only). */
function DeductionsLine({ m }: { m: NonNullable<DealCollection["money"]> }) {
  const t = useTranslations("deals.money");
  const nz = (v: string) => Number(v) > 0;
  return <>{[
    t("net", { amount: money(m.net) }),
    nz(m.vat) && t("vat", { amount: money(m.vat) }), nz(m.incomeTax) && t("incomeTax", { amount: money(m.incomeTax) }),
    nz(m.invoicePurchase) && t("invoice", { amount: money(m.invoicePurchase) }), nz(m.externalCommission) && t("external", { amount: money(m.externalCommission) }),
    nz(m.officeManager) && t("om", { pct: String(m.officeManagerPct), amount: money(m.officeManager) }), nz(m.tl) && t("tl", { pct: String(m.tlPct), amount: money(m.tl) }),
    nz(m.charity) && t("charity", { pct: String(m.charityPct), amount: money(m.charity) }), nz(m.ops) && t("ops", { amount: money(m.ops) }),
  ].filter(Boolean).join(" · ")}</>;
}

/** Piasters from a typed amount: 0 when empty, NaN when it isn't one. */
const typed = (v: FormDataEntryValue | null) => { const s = String(v ?? "").trim(); if (!s) return 0; try { return fromDecimal(s); } catch { return NaN; } };

/**
 * «سجّل تحصيل» (5.3, the accountant's meeting 4 Nov · client 2/12): from the client / owner, the safe / bank, the amount
 * (any — the expected commission is only the salesperson's estimate), the date and the revenue line; the optional taxes
 * and deductions with the NET they leave; and when a side brought less than expected, «فاضل فلوس من الصفقة؟».
 */
function Collect({ d, onDone }: { d: DealSheetRow; onDone: () => Promise<unknown> }) {
  const t = useTranslations("deals.collect");
  const td = useTranslations("deals");
  const run = useAction();
  const cash = useCashAccounts(true).data;
  const opts = useCollectForm(true).data;
  // client 14/12 (Ahmed Ashraf): the TL's % isn't picked — it's their team's tier for the year so far, worked out on save
  const tiers = useQuery({ queryKey: ["deals", d.id, "tl-tiers"], queryFn: () => api.get<DealTlTiers>(`/deals/${d.id}/tl-tiers`) }).data;
  const form = useRef<HTMLFormElement>(null);
  const [, redraw] = useState(0);
  const [more, setMore] = useState<"" | "yes" | "no">("");
  const f = form.current ? new FormData(form.current) : null;
  const amount = typed(f?.get("amount") ?? null), side = (f?.get("side") ?? "client") as "owner" | "client";
  const ded = { ...NO_DEDUCTIONS, vat: typed(f?.get("vat") ?? null), incomeTax: typed(f?.get("incomeTax") ?? null), invoicePurchase: typed(f?.get("invoicePurchase") ?? null),
    external: typed(f?.get("externalCommission") ?? null), charityPct: Number(f?.get("charityPct") || 0) };
  const ok = [amount, ded.vat, ded.incomeTax, ded.invoicePurchase, ded.external].every(Number.isFinite) && amount > 0;
  const split = ok ? collectionSplit(amount, ded, opts?.officeManagerPct ?? 0) : null;
  // the same rule as the API (domain asksRest): after this one, a side still brought less than the salesperson expected
  const has = (v: string) => v !== "" && Number.isFinite(Number(v));
  const asks = ok && has(d.collectedOwner) && has(d.collectedClient) &&
    (fromDecimal(d.collectedOwner) + (side === "owner" ? amount : 0) < fromDecimal(d.commissionOwner) || fromDecimal(d.collectedClient) + (side === "client" ? amount : 0) < fromDecimal(d.commissionClient));
  const send = onFormSubmit((v) => run(async () => {
    const s = (k: string) => String(v.get(k) ?? "").trim() || undefined;
    const r = await api.post<DealCollected>(`/deals/${d.id}/collections`, {
      side: v.get("side"), toId: v.get("toId"), amount: s("amount"), date: v.get("date"), revenueId: v.get("revenueId"),
      invoice: v.get("invoice"), vat: s("vat"), incomeTax: s("incomeTax"), invoicePurchase: s("invoicePurchase"), externalCommission: s("externalCommission"),
      charityPct: Number(v.get("charityPct") || 0) || undefined,
      ...(asks && more ? { more: more === "yes", ...(more === "yes" ? { rest: s("rest"), restDueOn: s("restDueOn") } : {}) } : {}),
    });
    form.current?.reset(); // saved: an empty form for the next one, not this one's amount pressed again
    setMore("");
    await onDone();
    return r;
  }, t("saved")));
  return (
    <form className="grid" ref={form} onSubmit={send} onInput={() => redraw((n) => n + 1)} onReset={() => redraw((n) => n + 1)}>
      <Field label={t("from")} req><select name="side" defaultValue="client"><option value="client">{td("fromClient")}</option><option value="owner">{td("fromOwner")}</option></select></Field>
      <Field label={t("to")} req>
        <select name="toId" required defaultValue=""><option value="" disabled>{cash ? td("pick") : td("loading")}</option>{cash?.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
      </Field>
      <Field label={t("amount")} req><MoneyInput name="amount" required placeholder={t("amountPh")} /></Field>
      <Field label={t("date")} req><DateInput name="date" defaultValue={localDate(new Date())} min={localDate(new Date(d.closedAt))} max={localDate(new Date())} required /></Field>
      <Field label={t("revenue")} req wide>
        <select name="revenueId" required defaultValue=""><option value="" disabled>{td("pick")}</option>{opts?.incomes.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}</select>
      </Field>
      {/* client 14/12: is the deal closed on an invoice, and whose — Places' own or a company outside */}
      <Field label={t("invoiceQ")} req wide>
        <select name="invoice" required defaultValue="">
          <option value="" disabled>{td("pick")}</option>
          <option value="none">{t("invoiceBy.none")}</option>
          <option value="places">{t("invoiceBy.places")}</option>
          <option value="other">{t("invoiceBy.other")}</option>
        </select>
      </Field>
      <fieldset className="wide grid deductions">
        <legend>{t("deductions")}</legend>
        <Field label={t("vat")}><input name="vat" inputMode="decimal" pattern="\d+(\.\d{1,2})?" placeholder="0" /></Field>
        <Field label={t("incomeTax")}><input name="incomeTax" inputMode="decimal" pattern="\d+(\.\d{1,2})?" placeholder="0" /></Field>
        <Field label={t("invoice")}><input name="invoicePurchase" inputMode="decimal" pattern="\d+(\.\d{1,2})?" placeholder="0" /></Field>
        <Field label={t("external")}><input name="externalCommission" inputMode="decimal" pattern="\d+(\.\d{1,2})?" placeholder="0" /></Field>
        <Field label={t("charity")}><select name="charityPct" defaultValue=""><option value="">{t("none")}</option>{opts?.charityPcts.map((p) => <option key={p} value={p}>{p}%</option>)}</select></Field>
        <Field label={t("tl")}>
          <p className="hint">{!tiers ? td("loading") : tiers.tls.length ? tiers.tls.map((x) => t("tlAuto", { name: x.name, pct: String(x.pct), achieved: String(x.achievedPercent) })).join(" · ") : t("tlNone")}</p>
        </Field>
        {split && <p className="hint wide">{split.net < 0 ? t("tooMuch") : t("netPreview", { net: money(toDecimal(split.net)), om: money(toDecimal(split.officeManager)), pct: String(split.officeManagerPct) })}</p>}
      </fieldset>
      {asks && (
        <fieldset className="wide grid">
          <legend>{t("more")}</legend>
          <div className="row wide" role="radiogroup" aria-label={t("more")}>
            <label className="row"><input type="radio" name="more" value="yes" checked={more === "yes"} onChange={() => setMore("yes")} required />{t("moreYes")}</label>
            <label className="row"><input type="radio" name="more" value="no" checked={more === "no"} onChange={() => setMore("no")} required />{t("moreNo")}</label>
          </div>
          {more === "yes" && <>
            <Field label={t("rest")} req><input name="rest" inputMode="decimal" pattern="\d+(\.\d{1,2})?" required /></Field>
            <Field label={t("restDueOn")} req><DateInput name="restDueOn" min={localDate(new Date())} required /></Field>
          </>}
          {more === "no" && <p className="hint wide">{t("closesHint")}</p>}
        </fieldset>
      )}
      <div className="row end wide"><button className="btn ghost" disabled={run.busy}><Icon name="plus" />{t("submit")}</button></div>
    </form>
  );
}

/**
 * «المطالبات وإيصالات الاستلام» (9.17, demo claims.js `claimsBlock`). A claim isn't linked to a deal in the API yet, so the
 * drawer lists the caller's claims on this company and unit, and «اطلب مطالبة» fills both in.
 */
function Claims({ d, list, asks }: { d: DealSheetRow; list: boolean; asks: boolean }) {
  const t = useTranslations("deals.claims");
  const td = useTranslations("deals");
  const { can } = useMe();
  const { fields } = useOnly();
  const q = useClaimsAll();
  const [asking, setAsking] = useState(false);
  // client 16/12: the claims list rides on «الـ TCR والمطالبات», «طلب مطالبة» is a part of its own
  const ask = live(d.status) && can("deals", "create") && asks;
  if (!q.data || (!list && !ask)) return null;
  const mine = q.data.items.filter((c) => c.company === d.company && c.unit === d.unitCode);
  return (
    <section className="card flat">
      <Head icon="file" title={t("title")} sub={t("sub")} extra={list && mine.length ? <Chip plain>{mine.length}</Chip> : undefined} />
      {list && mine.map((c) => (
        <div key={c.id} className="line-item">
          <span><b className="mono">{c.no}</b> · {c.company} · <b>{money(c.amount)}</b> <Chip plain tone={c.status === "paid" ? "ok" : c.status === "rejected" ? "bad" : "warn"}>{serverText(c.label)}</Chip>{c.einvoice && <small className="hint">{t("invoice", { no: c.einvoice.no })}</small>}</span>
          <span className="row">
            {c.status !== "requested" && c.status !== "rejected" && <a className="btn ghost sm" href={`/api/v1/claims/${c.id}/pdf?doc=claim`} target="_blank" rel="noreferrer">{t("claim")}</a>}
            {c.status === "paid" && <a className="btn sm" href={`/api/v1/claims/${c.id}/pdf?doc=receipt`} target="_blank" rel="noreferrer">{t("receipt", { no: c.receiptNo ?? "" })}</a>}
          </span>
        </div>
      ))}
      {ask && <div className="row end"><button className="btn ghost sm" onClick={() => setAsking(true)}><Icon name="plus" />{t("ask")}</button></div>}
      {asking && <NewClaim entities={q.data.entities} initial={{ company: d.company, unit: d.unitCode, unitInfo: [fields.shows("location") && d.location, fields.shows("space") && td("sqm", { space: num(d.space) }), fields.shows("type") && d.type].filter(Boolean).join(" · ") }} onClose={() => setAsking(false)} />}
    </section>
  );
}
