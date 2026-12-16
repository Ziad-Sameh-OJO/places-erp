"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import type { UnitDetail, UnitRow } from "@places/contracts";
import { RENT_ALERT_MAX_MONTHS, RENT_ALERT_MONTHS, confirmsClose, localDate, marksSold, rentAlertDay, rentRented, sideFor } from "@places/domain";
import { DateInput, Field, Icon, Modal, Note, useAction, useConfirm } from "@/components/ui";
import { api } from "@/lib/api";
import { day, fullDay } from "@/lib/format";
import { useFields, useMe } from "@/lib/me";

/** Client 29/11 · what the Rent modals send: «مؤجرة لحد» and how many months before it the alarm comes. */
export interface RentDates { rentedUntil: string; alertMonthsBefore: number }

/** «مؤجرة لحد» + «الألارم قبلها بـ [6] شهور», with the day it works out to under it (the API checks the same rule). */
export function RentDateFields({ value, onChange }: { value: RentDates; onChange: (v: RentDates) => void }) {
  const t = useTranslations("inventory.rent");
  const ok = /^\d{4}-\d{2}-\d{2}$/.test(value.rentedUntil) && Number.isInteger(value.alertMonthsBefore) && value.alertMonthsBefore >= 1 && value.alertMonthsBefore <= RENT_ALERT_MAX_MONTHS;
  const alert = ok ? rentAlertDay(value.rentedUntil, value.alertMonthsBefore) : null;
  return (
    <>
      <Field label={t("rentedUntil")} req><DateInput value={value.rentedUntil} min={localDate(new Date())} onChange={(e) => onChange({ ...value, rentedUntil: e.target.value })} /></Field>
      <Field label={t("alertBefore")}>
        <div className="row">
          <input type="number" min={1} max={RENT_ALERT_MAX_MONTHS} step={1} style={{ width: 80 }} value={Number.isNaN(value.alertMonthsBefore) ? "" : value.alertMonthsBefore}
            onChange={(e) => onChange({ ...value, alertMonthsBefore: e.target.valueAsNumber })} />
          <span>{t("months")}</span>
        </div>
        {alert && <span className="hint">{alert < localDate(new Date()) ? t("alertPast") : t("alertDay", { day: fullDay(alert) })}</span>}
      </Field>
    </>
  );
}

const refresh = (qc: ReturnType<typeof useQueryClient>) =>
  Promise.all([qc.invalidateQueries({ queryKey: ["unit"] }), qc.invalidateQueries({ queryKey: ["units"] }), qc.invalidateQueries({ queryKey: ["tasks"] })]);

/** A modal with the two fields (and a comment for «اتأجرت»), sending them to `path`. */
function RentModal({ title, hint, initial, withComment, onSave, onClose }: {
  title: string; hint: string; initial: RentDates; withComment?: boolean; onSave: (body: RentDates & { comment?: string }) => Promise<void>; onClose: () => void;
}) {
  const t = useTranslations("inventory.rent");
  const [v, setV] = useState(initial);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { await onSave({ ...v, ...(withComment && comment.trim() ? { comment: comment.trim() } : {}) }); } finally { setBusy(false); }
  };
  return (
    <Modal title={title} onClose={onClose}>
      <div className="grid">
        <RentDateFields value={v} onChange={setV} />
        {withComment && <Field label={t("comment")} wide><textarea value={comment} onChange={(e) => setComment(e.target.value)} maxLength={1000} /></Field>}
        <div className="row end wide">
          <span className="hint spacer">{hint}</span>
          <button className="btn" disabled={busy || !v.rentedUntil} onClick={() => void save()}><Icon name="check" />{t("save")}</button>
        </div>
      </div>
    </Modal>
  );
}

/**
 * Close-confirm of a Rent Done Deal (Q16): Manar writes until when it's rented and the alarm before it, then confirms.
 * `onConfirm` posts the confirm with the body.
 */
export function RentConfirmModal({ code, label, onConfirm, onClose }: { code: string; label: string; onConfirm: (body: RentDates) => Promise<void>; onClose: () => void }) {
  const t = useTranslations("inventory.rent");
  return <RentModal title={`${label} · ${code}`} hint={t("confirmHint")} initial={{ rentedUntil: "", alertMonthsBefore: RENT_ALERT_MONTHS }} onSave={onConfirm} onClose={onClose} />;
}

/**
 * Client 29/11 · the unit's Rent side in the drawer: rented → «مؤجرة لحد … · الألارم يوم …» with Manar's edit and
 * «اتفضت» (only for a rent she marked herself: a Done Deal's reopens with the deal, the API refuses otherwise);
 * available → Manar's «اتأجرت» (rented outside us, found in the owner follow-up).
 */
export function RentStatus({ u }: { u: UnitDetail }) {
  const t = useTranslations("inventory.rent");
  const { me, part } = useMe();
  const fields = useFields("inventory");
  const qc = useQueryClient();
  const run = useAction();
  const ask = useConfirm();
  const [open, setOpen] = useState<"rented" | "edit" | null>(null);
  if (!sideFor(u, "Rent") || !fields.shows("rentedUntil")) return null;
  // client 16/12 (Nancy): «اتأجرت · اتباعت من برّه ومعاد الإيجار» is a part of the drawer on top of Manar's role
  const keeper = !!me && confirmsClose(me.roles, "Rent") && fields.edits("rentedUntil") && part("inventory", "btnMarkClosed");
  const rented = rentRented(u);
  const dealHeld = u.locks.some((l) => l.type === "Rent");
  const done = async (toast: string, call: () => Promise<unknown>) => run(async () => { await call(); setOpen(null); await refresh(qc); }, toast);
  const free = async () => {
    if (!(await ask({ verb: "apply", text: t("freeConfirm", { code: u.code }) }))) return;
    void done(t("freeToast", { code: u.code }), () => api.del(`/inventory/units/${u.id}/rented`));
  };
  if (!rented) {
    if (!keeper || dealHeld) return null;
    return (
      <>
        <button className="btn ghost" onClick={() => setOpen("rented")}><Icon name="handshake" />{t("rented")}</button>
        {open === "rented" && <RentModal title={`${t("rentedTitle")} · ${u.code}`} hint={t("rentedHint")} withComment initial={{ rentedUntil: "", alertMonthsBefore: RENT_ALERT_MONTHS }}
          onSave={(body) => done(t("savedToast"), () => api.post(`/inventory/units/${u.id}/rented`, body))} onClose={() => setOpen(null)} />}
      </>
    );
  }
  return (
    <Note>
      {u.rentedUntil ? t("info", { until: day(u.rentedUntil), alert: day(u.rentAlertOn) }) : t("noDates")}{" "}
      {keeper && <button className="btn sm ghost" onClick={() => setOpen("edit")}>{t("edit")}</button>}{" "}
      {keeper && !dealHeld && <button className="btn sm ghost" onClick={free}>{t("free")}</button>}
      {open === "edit" && <RentModal title={`${t("rentedUntil")} · ${u.code}`} hint={t("editHint")}
        initial={{ rentedUntil: u.rentedUntil ?? "", alertMonthsBefore: u.alertMonthsBefore ?? RENT_ALERT_MONTHS }}
        onSave={(body) => done(t("savedToast"), () => api.put(`/inventory/units/${u.id}/rent-dates`, body))} onClose={() => setOpen(null)} />}
    </Note>
  );
}

/**
 * client 14/12 «وقت ما اسلكت يظهر لي رنتد، او اوديه سولد لو كان ريسيل»: one unit picked on the sheet → the bottom bar
 * offers «اتأجرت» for its free Rent side (the rent dates, as in the drawer) or «اتباعت» for its free Resale side. It
 * goes to «Rented / Sold». Only for whoever confirms that close (Manar); the API checks it again.
 */
export function PickedClose({ u, onDone }: { u: UnitRow; onDone: () => void }) {
  const t = useTranslations("inventory.rent");
  const { me, part } = useMe();
  const qc = useQueryClient();
  const run = useAction();
  const ask = useConfirm();
  const [renting, setRenting] = useState(false);
  const free = (side: "type" | "also" | null) => !!side && (side === "type" ? u.status : u.alsoStatus) === "available";
  const marks = part("inventory", "btnMarkClosed"); // client 16/12: the same part as the drawer's
  const rent = me && marks && confirmsClose(me.roles, "Rent") && free(sideFor(u, "Rent"));
  const sell = me && marks && marksSold(me.roles) && free(sideFor(u, "Resale"));
  const done = (toast: string, call: () => Promise<unknown>) => run(async () => { await call(); setRenting(false); await refresh(qc); onDone(); }, toast);
  const sold = async () => {
    if (!(await ask({ verb: "apply", text: t("soldConfirm", { code: u.code }) }))) return;
    void done(t("soldToast", { code: u.code }), () => api.post(`/inventory/units/${u.id}/sold`, {}));
  };
  return (
    <>
      {rent && <button className="btn sm" onClick={() => setRenting(true)}><Icon name="handshake" />{t("rented")}</button>}
      {sell && <button className="btn sm" onClick={() => void sold()}><Icon name="check" />{t("sold")}</button>}
      {renting && <RentModal title={`${t("rentedTitle")} · ${u.code}`} hint={t("rentedHint")} withComment initial={{ rentedUntil: "", alertMonthsBefore: RENT_ALERT_MONTHS }}
        onSave={(body) => done(t("savedToast"), () => api.post(`/inventory/units/${u.id}/rented`, body))} onClose={() => setRenting(false)} />}
    </>
  );
}
