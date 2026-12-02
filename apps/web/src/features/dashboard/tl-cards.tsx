"use client";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { TlApproval } from "@places/contracts";
import { localDate } from "@places/domain";
import { Card, Chip, Field, Modal, onFormSubmit, useAction, useConfirm } from "@/components/ui";
import { api } from "@/lib/api";
import { day, num } from "@/lib/format";
import { serverText } from "@/lib/server-text";

const path = (r: TlApproval) => `/hr/${r.kind === "leave" ? "leaves" : "excuses"}/${r.id}`;
const tomorrowOf = (today: string) => new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/**
 * client 2/12 «طلبات مستنية موافقتك»: his team's leaves (any type: «شغل من بره», «عذر غياب»…) and Excuses waiting for the
 * Team Leader, soonest first — tomorrow's marked — with «موافق» / «رفض» right here instead of WhatsApp. The hr
 * endpoints decide whose turn it is.
 */
export function ApprovalsCard({ rows }: { rows: TlApproval[] }) {
  const t = useTranslations("dashboard.tl.approvals");
  const qc = useQueryClient(), run = useAction();
  const ask = useConfirm();
  const [reject, setReject] = useState<TlApproval | null>(null);
  const tomorrow = tomorrowOf(localDate(new Date()));
  const done = () => qc.invalidateQueries({ queryKey: ["dashboard", "tl"] });
  const approve = async (r: TlApproval) => (await ask({ verb: "approve", what: r.name })) && run(async () => { await api.post(`${path(r)}/approve`); await done(); }, t("approved", { name: r.name }));
  return (
    <Card title={t("title")} sub={t("sub", { n: num(rows.length) })} icon="check">
      {!rows.length ? <p className="hint">{t("none")}</p> : (
        <div className="attn-list dash-scroll">
          {rows.map((r) => (
            <div key={`${r.kind}-${r.id}`} className="acct">
              <span className="spacer">
                {r.name}
                <small>{serverText(r.type)} · {r.from === r.to ? day(r.from) : `${day(r.from)} ← ${day(r.to)}`}{r.days ? ` · ${t("days", { n: r.days })}` : ""}</small>
                {r.reason && <small>{r.reason}</small>}
              </span>
              {r.from === tomorrow && <Chip tone="info">{t("tomorrow")}</Chip>}
              <button type="button" className="btn sm" disabled={run.busy} onClick={() => approve(r)}>{t("approve")}</button>
              <button type="button" className="btn ghost sm" disabled={run.busy} onClick={() => setReject(r)}>{t("reject")}</button>
            </div>
          ))}
        </div>
      )}
      {reject && (
        <Modal title={t("rejectTitle", { name: reject.name })} onClose={() => setReject(null)}>
          <form className="grid" onSubmit={onFormSubmit(async (f) => (await ask({ verb: "reject", what: reject.name })) && run(async () => { await api.post(`${path(reject)}/reject`, { reason: f.get("reason") }); await done(); setReject(null); }, t("rejected")))}>
            <Field label={t("reason")} req wide><input name="reason" required minLength={2} maxLength={300} /></Field>
            <div className="row end wide"><button className="btn danger" disabled={run.busy}>{t("reject")}</button></div>
          </form>
        </Modal>
      )}
    </Card>
  );
}
