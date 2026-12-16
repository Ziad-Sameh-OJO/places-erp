"use client";
import { useEffect, useState } from "react";
import { newParam } from "@/lib/new-param";
import { useTranslations } from "next-intl";
import { Note, Tabs } from "@/components/ui";
import { useMe } from "@/lib/me";
import { RolesTab } from "@/features/access/roles";
import { UsersTab } from "@/features/access/users";
import { AuditTab } from "@/features/access/audit";

type Tab = "roles" | "users" | "audit";
/** client 16/12 (Nancy): each tab is a part of the page of its own (the API checks the same parts) */
const TAB_PART: Record<Tab, string> = { roles: "tabRoles", users: "tabUsers", audit: "tabAudit" };

/** M-09 · الأدوار والصلاحيات. */
export default function AccessPage() {
  const t = useTranslations("pages.access");
  const tAccess = useTranslations("access");
  const { me, part } = useMe();
  const [pick, setTab] = useState<Tab>("roles");
  useEffect(() => { if (newParam() === "1") setTab("users"); }, []); // «جديد ← مستخدم جديد» (0.16): the accounts tab opens its form
  const tabs = (["roles", "users", "audit"] as const).filter((k) => part("access", TAB_PART[k]));
  // a closed tab falls back to the first open one
  const tab: Tab | undefined = tabs.includes(pick) ? pick : tabs[0];
  if (me && !tab) return <Note>{tAccess("noTabs")}</Note>;
  const label: Record<Tab, string> = { roles: t("roles"), users: t("users"), audit: t("audit") };
  return (
    <>
      <div className="row"><Tabs<Tab> value={tab ?? "roles"} onChange={setTab} items={tabs.map((k) => [k, label[k]])} /></div>
      {tab === "roles" ? <RolesTab /> : tab === "users" ? <UsersTab /> : tab === "audit" ? <AuditTab /> : null}
    </>
  );
}
