"use client";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { OwnerDataAccessView } from "@places/contracts";
import { Icon, Modal, Note, useAction } from "@/components/ui";
import { api } from "@/lib/api";
import { serverText } from "@/lib/server-text";

/**
 * Client 29/11 «منار فقط اللي بتشوف [بيانات الملاك] وهي بتتحكم في البرميشن مين يشوفها تاني»: Manar (and the Super
 * Admin) switch the owners' data on for a person; it applies at once (the API reads it on every request).
 */
export function OwnerDataAccess() {
  const t = useTranslations("inventory");
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const data = useQuery({ queryKey: ["inventory", "owner-data-access"], queryFn: () => api.get<OwnerDataAccessView>("/inventory/owner-data-access") });
  const run = useAction(), qc = useQueryClient();
  const set = (userId: string, name: string, on: boolean) => void run(async () => {
    await api.put(`/inventory/owner-data-access/${userId}`, { on });
    await qc.invalidateQueries({ queryKey: ["inventory", "owner-data-access"] });
  }, on ? t("ownerData.on", { name }) : t("ownerData.off", { name }));
  const d = data.data;
  // the ones who have it first, so she sees at a glance who she opened it to
  const people = d ? d.people.filter((p) => p.name.toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => Number(d.on.includes(b.userId)) - Number(d.on.includes(a.userId))) : [];
  return (
    <>
      <button className="btn ghost" onClick={() => setOpen(true)}><Icon name="lock" />{t("ownerData.button", { n: d?.on.length ?? 0 })}</button>
      {open && d && (
        <Modal title={t("ownerData.title")} onClose={() => setOpen(false)}>
          <Note>{t("ownerData.note")}</Note>
          <div className="toolbar"><label className="search"><Icon name="search" /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("ownerData.search")} aria-label={t("ownerData.search")} /></label></div>
          <div className="rp-access">
            {people.map((p) => (
              <label key={p.userId} className="tog"><input type="checkbox" checked={d.on.includes(p.userId)} onChange={(e) => set(p.userId, p.name, e.target.checked)} />
                <span>{p.name} <small className="hint">{serverText(p.role)}</small></span></label>
            ))}
          </div>
        </Modal>
      )}
    </>
  );
}
