"use client";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { ClientFile } from "@places/contracts";
import { Note, useAction } from "@/components/ui";
import { api } from "@/lib/api";
import { useFields, useMe } from "@/lib/me";
import { day } from "@/lib/format";
import { useSide } from "./client-bits";

/**
 * M-10 3.1 «موافقة على التواصل التسويقي» (اه / لا) and M-10 2.3 «عميل عايز يمسح بياناته: الطلب بيروح للإدارة».
 * Whoever may log a contact on the file writes them; everyone else reads.
 */
export function PrivacyBits({ file }: { file: ClientFile }) {
  const t = useTranslations("clients.privacy");
  const { can } = useMe();
  const side = useSide(file.kind);
  const run = useAction();
  const qc = useQueryClient();
  const fields = useFields("clients"); // M-09: hidden = gone, read only = shown, not editable
  // client 16/12 (Nancy): «الموافقة وطلب المسح» is a part of the file's side of the page; read only without it
  const writes = can("clients", "create") && side("btnConsent");
  const editable = writes && fields.edits("marketingConsent");
  const asks = writes && fields.edits("deletionAsked");
  const refresh = () => qc.invalidateQueries({ queryKey: ["client", file.id] });
  const setConsent = (v: string) => run(async () => {
    await api.put(`/clients/${file.id}/consent`, { consent: v === "yes" });
    await refresh();
  }, t("saved"));
  const askDeletion = () => {
    const reason = window.prompt(t("why"));
    if (!reason) return;
    void run(async () => {
      await api.post(`/clients/${file.id}/deletion-request`, { reason });
      await refresh();
    }, t("sent"));
  };
  const consent = file.marketingConsent == null ? "" : file.marketingConsent ? "yes" : "no";
  return (
    <>
      <div className="row">
        {fields.shows("marketingConsent") && <><span className="hint">{t("consentLabel")}</span>
        {editable
          ? <select value={consent} onChange={(e) => void setConsent(e.target.value)} aria-label={t("consent")}>
              {consent === "" && <option value="">{t("notAsked")}</option>}
              <option value="yes">{t("yes")}</option><option value="no">{t("no")}</option>
            </select>
          : <b>{consent === "yes" ? t("yes") : consent === "no" ? t("no") : "—"}</b>}</>}
        <span className="spacer" />
        {asks && !file.deletionAsked && <button className="btn ghost sm" onClick={askDeletion}>{t("ask")}</button>}
      </div>
      {file.deletionAsked && (
        <Note kind="warn">{t("pending")} · {file.deletionAsked.reason} · {file.deletionAsked.by ?? "—"} · {day(file.deletionAsked.at)}</Note>
      )}
    </>
  );
}
