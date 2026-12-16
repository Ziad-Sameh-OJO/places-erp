"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Icon, useAction, useToast } from "@/components/ui";

/**
 * Client 14/12 «From inventory»: Manar picks units (their owners' numbers) or Not Active rows and sends them to one
 * salesperson's Calls, under a title. He answers them like Marwa (No Answer · Not True · Done)
 * and his answer lands in the Not Active at once (Nancy 16/12: no review).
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
