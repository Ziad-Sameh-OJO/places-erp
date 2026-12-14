"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { CallRowView } from "@places/contracts";
import { api } from "@/lib/api";
import { ago } from "@/lib/format";
import { Card, Chip, Icon, Table, useAction, useToast } from "@/components/ui";

/**
 * Client 14/12 «From inventory»: Manar picks units (their owners' numbers) or Not Active rows and sends them to one
 * salesperson's Calls, under a title. He answers them like Marwa (No Answer · Not True · Done) and she reviews it.
 */
export function SendToCalls({ kind, ids, onDone }: { kind: "units" | "notactive"; ids: string[]; onDone: () => void }) {
  const t = useTranslations("calls.toCalls");
  const run = useAction();
  const toast = useToast();
  const qc = useQueryClient();
  const sellers = useQuery({ queryKey: ["calls", "sellers"], queryFn: () => api.get<{ id: string; name: string }[]>("/calls/sellers") }).data ?? [];
  const [to, setTo] = useState("");
  const [title, setTitle] = useState("");
  const send = () => run(async () => {
    await api.post(`/calls/send/${kind}`, { to, title: title.trim(), ids });
    await qc.invalidateQueries({ queryKey: ["calls"] });
    toast(t("sent", { count: ids.length, name: sellers.find((s) => s.id === to)?.name ?? "" }));
    onDone();
  });
  return (
    <div className="note calls-send"><Icon name="phone" />
      <span className="spacer">{t("picked", { count: ids.length })}</span>
      <select value={to} onChange={(e) => setTo(e.target.value)} aria-label={t("to")}>
        <option value="">{t("to")}</option>
        {sellers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
      <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder={t("title")} aria-label={t("title")} />
      <button className="btn sm" disabled={run.busy || !to || title.trim().length < 2} onClick={() => void send()}><Icon name="send" />{t("send")}</button>
    </div>
  );
}

/** Manar's «نتايج الكولز» on her Not Active page: the salespeople's answers waiting for her; approved, they land in the Not Active. */
export function CallResultsReview() {
  const t = useTranslations("calls");
  const run = useAction();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["calls", "reviews"], queryFn: () => api.get<CallRowView[]>("/calls/reviews") });
  const rows = q.data ?? [];
  if (!rows.length) return null;
  const decide = (r: CallRowView, approve: boolean) => {
    const reason = approve ? undefined : window.prompt(t("rejectReason"))?.trim();
    if (!approve && !reason) return;
    void run(async () => {
      await api.post(`/calls/rows/${r.id}/review`, { approve, ...(reason ? { reason } : {}) });
      await qc.invalidateQueries({ queryKey: ["calls"] });
      await qc.invalidateQueries({ queryKey: ["not-active"] });
    }, approve ? t("reviewApproved") : t("rejected"));
  };
  return (
    <Card title={t("toCalls.reviewsTitle")} icon="phone" sub={t("toCalls.reviewsSub")} extra={<Chip tone="warn">{rows.length}</Chip>}>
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
    </Card>
  );
}
