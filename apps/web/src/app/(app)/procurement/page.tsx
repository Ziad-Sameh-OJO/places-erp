"use client";
import { useTranslations } from "next-intl";
import { Note } from "@/components/ui";
import { useMe } from "@/lib/me";
import { Purchases } from "@/features/procurement/purchases";
import { CustodyCard } from "@/features/procurement/custody-card";
import { OfficeCards } from "@/features/procurement/office-assets";

/** M-08 · المشتريات, as the demo lays it out: the requests and the budget (10.1–10.3), then the office cards (10.4). */
export default function ProcurementPage() {
  const t = useTranslations("pages.procurement");
  const tp = useTranslations("procurement");
  const { me, part } = useMe();
  // client 16/12 (Nancy): every section of the page is a part of its own; all of them closed → say so, not a blank page
  const none = !!me && !part("procurement", "secList", "secBudget", "secCustody", "secAssets");
  return (
    <>
      {none && <Note kind="warn">{tp("sectionsClosed")}</Note>}
      <Purchases />
      <OfficeCards lead={<CustodyCard />} />
      <Note>{t("budgetNote")}</Note>
    </>
  );
}
