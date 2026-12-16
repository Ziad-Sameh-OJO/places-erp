"use client";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { UnitDetail } from "@places/contracts";
import { Icon, Note, useAction, useConfirm } from "@/components/ui";
import { api } from "@/lib/api";
import { day } from "@/lib/format";
import { useMe } from "@/lib/me";
import { RentConfirmModal, type RentDates } from "./rent-dates";

const closedAs = (type: string) => (type === "Rent" ? "Rented" : "Sold");

/**
 * Q16 (demo unit drawer): a Done Deal approved on the unit waits for Manar (Rent) or Randa (Resale / Income) to
 * confirm the close; a confirmed one says which deal closed which side (Q17: the other side stays open). A Rent close
 * asks Manar «مؤجرة لحد» and the alarm before it first (client 29/11).
 */
export function CloseRequests({ unit }: { unit: UnitDetail }) {
  const t = useTranslations("inventory.closeRequests");
  const qc = useQueryClient();
  const run = useAction();
  const ask = useConfirm();
  const confirmer = (type: string) => (type === "Rent" ? t("manar") : t("randa"));
  // client 16/12 (Nancy): «تأكيد الإقفال» is a part of the drawer on top of who confirms which type (the API's canConfirm)
  const closes = useMe().part("inventory", "btnCloseConfirm");
  const [renting, setRenting] = useState<string | null>(null);
  const closeDeal = async (dealId: string, type: string, rent?: RentDates) => { if (await ask({ verb: "close", what: unit.code })) await run(async () => {
    await api.post(`/inventory/units/${unit.id}/locks/${dealId}/confirm`, rent ?? {});
    setRenting(null);
    await Promise.all([qc.invalidateQueries({ queryKey: ["unit"] }), qc.invalidateQueries({ queryKey: ["units"] })]);
  }, t("closedToast", { code: unit.code, as: closedAs(type) })); };
  return (
    <>
      {unit.locks.map((l) => l.status === "pending"
        ? (
          <Note key={l.dealId} kind="warn">
            <b>{t("approved", { code: l.dealCode })}</b> {t("waits", { type: l.type, who: confirmer(l.type) })}{" "}
            {l.canConfirm && closes && <button className="btn sm" onClick={() => (l.type === "Rent" ? setRenting(l.dealId) : void closeDeal(l.dealId, l.type))}><Icon name="check" />{t("confirm", { as: closedAs(l.type) })}</button>}
          </Note>
        )
        : <Note key={l.dealId}>{t("closed", { type: l.type, as: closedAs(l.type), code: l.dealCode })}{l.lockedAt ? ` · ${day(l.lockedAt)}` : ""}</Note>)}
      {renting && <RentConfirmModal code={unit.code} label={t("confirm", { as: "Rented" })} onConfirm={(rent) => closeDeal(renting, "Rent", rent)} onClose={() => setRenting(null)} />}
    </>
  );
}
