"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import Link from "next/link";
import type { UnitOverview } from "@places/contracts";
import { Card, Icon } from "@/components/ui";
import { api } from "@/lib/api";
import { day, num } from "@/lib/format";
import { serverText } from "@/lib/server-text";
import { Tile } from "./dashboard-page";

/**
 * client 14/12 «عايزه الداشبورد بتاعتي يكون فيها ملخص لكل حاجه» (Manar): the inventory at a glance — the sheet's
 * tiles and its tabs, the units entered this month, what waits for her (List requests, owner follow-ups, rents
 * ending), and the latest units. Every number opens its page.
 */
export function InventoryOverview() {
  const t = useTranslations("dashboard.inventory");
  const q = useQuery({ queryKey: ["units", "overview"], queryFn: () => api.get<UnitOverview>("/inventory/units/overview") });
  const o = q.data;
  if (!o) return null;
  const { summary: s, tabs } = o;
  const waiting: [string, number, string, "list" | "phone" | "clock" | "layers"][] = [
    [t("listRequests"), o.listRequests, "/inventory?lists=1", "list"],
    [t("followups"), o.followups, "/tasks", "phone"],
    [t("rentEnding"), o.rentEndingCount, "/inventory", "clock"],
    [t("notActive"), o.notActiveSheets, "/notactive", "layers"],
  ];
  return (
    <>
      <div className="kpis">
        <Tile label={t("available")} value={num(s.available)} sub={`Rent ${num(tabs.Rent)} · Resale ${num(tabs.Resale)} · Income ${num(tabs.Income)}${tabs.Primary ? ` · Primary ${num(tabs.Primary)}` : ""}`} icon="building" href="/inventory" />
        <Tile label={t("added")} value={num(o.added.month)} sub={t("addedSub", { quarter: num(o.added.quarter) })} icon="plus" href="/inventory" />
        <Tile label={t("closed")} value={num(tabs.closed)} sub="Rented / Sold" icon="handshake" href="/inventory" />
      </div>
      <div className="kpis">
        <Tile label={t("stale")} value={num(s.stale)} sub={t("staleSub")} icon="clock" href="/inventory" {...(s.stale ? { tone: "warn" as const } : {})} />
        <Tile label={t("missing")} value={num(s.missing)} sub={t("missingSub")} icon="alert" href="/inventory" {...(s.missing ? { tone: "warn" as const } : {})} />
        <Tile label={t("pdfDraft")} value={num(s.pdfDraft)} sub={t("pdfDraftSub")} icon="file" href="/inventory" />
      </div>
      <div className="cols">
        <Card title={t("waiting")} icon="bell">
          {waiting.map(([label, n, href, icon]) => (
            <Link key={label} href={href} className="line-item">
              <span><Icon name={icon} /> {label}</span><b className="num">{num(n)}</b>
            </Link>
          ))}
          {o.rentEnding.length > 0 && <>
            <p className="hint" style={{ marginTop: 10 }}>{t("rentEndingList")}</p>
            {o.rentEnding.map((u) => (
              <Link key={u.id} href={`/inventory?unit=${u.id}`} className="line-item">
                <span><b className="mono">{u.code}</b> · {serverText(u.project)}</span><span className="hint">{day(u.rentedUntil)}</span>
              </Link>
            ))}
          </>}
        </Card>
        <Card title={t("latest")} icon="building">
          {o.latest.length ? o.latest.map((u) => (
            <Link key={u.id} href={`/inventory?unit=${u.id}`} className="line-item">
              <span><b className="mono">{u.code}</b> · {serverText(u.project)} <span className="hint">· {u.type}</span></span><span className="hint">{day(u.createdAt)}</span>
            </Link>
          )) : <p className="hint">{t("noUnits")}</p>}
        </Card>
      </div>
    </>
  );
}
