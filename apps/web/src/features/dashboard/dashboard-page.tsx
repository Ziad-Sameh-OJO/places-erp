"use client";
import { useEffect, type ReactNode } from "react";
import { CampaignsOverview } from "./campaigns-overview";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import type { StageCount, TargetBar } from "@places/contracts";
import type { IconName } from "@places/ui";
import { fromDecimal, isOpenLead, stageLabel } from "@places/domain";
import { Card, Chip, Empty, Modal } from "@/components/ui";
import { KpiTile } from "@/components/blocks";
import { dateLocale, money, num } from "@/lib/format";
import { useMe } from "@/lib/me";
import { useHomePart } from "@/features/home/parts";
import { MyKpisCard } from "@/features/kpis/today";
import { Dashboard as FinanceDashboard } from "@/features/finance/dashboard";
import { AhmedPage } from "./ahmed-dashboard";
import { MoneyCell, MoneyShown, useMoneyMask, useMoneyShown } from "./money-mask";
import { SeatsDueCard } from "./seats-due-card";
import { markLanded, useDashboardLayout, useMyDashboard, usePerson } from "./use-dashboard";
import { seesInventoryTiles } from "@places/domain";
import { InventoryOverview } from "./inventory-overview";

/**
 * 14.1–14.3 · «Dashboard» (management meeting, 15 Nov): the owners' layout (Ahmed Islam's; client 29/11: Safwat gets the
 * same one), or the smaller one of the person's role. Every number opens the page behind it with the filter set.
 */
export function DashboardPage() {
  const t = useTranslations("dashboard");
  const layout = useDashboardLayout().data?.layout;
  useEffect(() => { markLanded(); }, []);
  if (!layout) return <Empty text={t("loading")} icon="clock" />;
  return layout === "role" ? <RoleDashboard /> : <AhmedPage kind={layout} />;
}

/** «Good morning, <الاسم>» (14.3) over the date; `slim` = one line beside the date (finance: the money comes first). */
function Hero({ sub, slim = false }: { sub: string; slim?: boolean }) {
  const t = useTranslations("dashboard");
  const { me } = useMe();
  const now = new Date();
  const hour = Number(now.toLocaleString("en-US", { timeZone: "Africa/Cairo", hour: "numeric", hourCycle: "h23" }));
  const date = now.toLocaleDateString(dateLocale(), { timeZone: "Africa/Cairo", weekday: "long", day: "numeric", month: "long" });
  return (
    <section className={slim ? "hero slim" : "hero"}>
      <div className="hero-txt">
        <span className="eyebrow">{date}</span>
        <h2><bdi dir="ltr">{t(hour < 12 ? "morning" : "evening", { name: me?.name.split(" ")[0] ?? "" })}</bdi></h2>
        {!slim && <p>{sub}</p>}
      </div>
    </section>
  );
}

/** A number that opens its page; a tile without a link is just shown. */
export function Tile({ label, value, sub, note, icon, href, tone, delta }: { label: string; value: ReactNode; sub?: string; note?: string; icon: IconName; href?: string; tone?: "ok" | "warn" | "bad"; delta?: number | null }) {
  const router = useRouter();
  return <KpiTile label={label} value={value} {...(sub ? { sub } : {})} {...(note ? { note } : {})} icon={icon} {...(tone ? { tone } : {})} delta={delta ?? null} {...(href ? { onClick: () => router.push(href) } : {})} />;
}

/** 14.2 «الشركة حسب المرحلة»: a bar each; a click opens the leads filtered by that stage. */
function Stages({ stages, title }: { stages: StageCount[]; title?: string }) {
  const t = useTranslations("dashboard.stages");
  const max = Math.max(1, ...stages.map((s) => s.count));
  return (
    <Card title={title ?? t("title")} icon="layers" sub={t("sub")}>
      <div className="hbars">
        {stages.map((s) => (
          <Link key={s.stage} href={isOpenLead(s.stage) ? `/leads?stage=${encodeURIComponent(s.stage)}` : "/deals"} className="hb" style={{ color: "inherit", textDecoration: "none" }}>
            <span className="hb-l">{stageLabel(s.stage)}</span><div className="bar"><i style={{ width: `${(s.count / max) * 100}%` }} /></div><span className="hb-v">{num(s.count)}</span>
          </Link>
        ))}
      </div>
    </Card>
  );
}

/** A target bar: «600,000 من 1,000,000 · 60%». */
function Goal({ label, bar, href }: { label: string; bar: TargetBar; href?: string }) {
  const hide = useMoneyMask();
  const t = useTranslations("dashboard.targets");
  const pct = bar.percent ?? 0;
  const body = (
    <div style={{ display: "grid", gap: 6 }}>
      <div className="row"><b>{label}</b><span className="spacer" /><Chip tone={pct >= 100 ? "ok" : pct >= 50 ? "warn" : "bad"}>{bar.percent == null ? "—" : `${bar.percent}%`}</Chip></div>
      <div className={`bar ${pct >= 100 ? "" : pct >= 50 ? "warn" : "bad"}`}><i style={{ width: `${Math.min(100, pct)}%` }} /></div>
      {bar.goal !== "" && <small className="hint">{fromDecimal(bar.goal) > 0 ? t("of", { achieved: hide(money(bar.achieved || null)), goal: hide(money(bar.goal)) }) : t("noGoal")}</small>}
    </div>
  );
  return href ? <Link href={href} style={{ color: "inherit", textDecoration: "none" }}>{body}</Link> : body;
}

/** 14.2 · a click on a person: Showings, Meetings and the target for the week, the month and the quarter. */
export function Person({ id, onClose }: { id: string; onClose: () => void }) {
  const hide = useMoneyMask();
  const t = useTranslations("dashboard.person");
  const p = usePerson(id).data;
  return (
    <Modal title={p ? t("title", { name: p.name }) : t("loading")} onClose={onClose}>
      {!p ? <p className="hint">{t("loading")}</p> : <div style={{ display: "grid", gap: 16 }}>
        {p.periods.map((x) => (
          <div key={x.key} style={{ display: "grid", gap: 8 }}>
            <div className="kpis sm">
              <KpiTile label={`${t(x.key)} · ${t("visits")}`} value={num(x.visits)} icon="pin" />
              <KpiTile label={`${t(x.key)} · ${t("meetings")}`} value={num(x.meetings)} icon="users" />
              <KpiTile label={`${t(x.key)} · ${t("achieved")}`} value={hide(money(x.target?.achieved || null))} icon="trend" />
            </div>
            {x.target?.goal ? <Goal label={`${t(x.key)} · ${t("target")}`} bar={x.target} /> : null}
          </div>
        ))}
        <div className="row end"><Link className="btn ghost sm" href="/reports">{t("open")}</Link></div>
      </div>}
    </Modal>
  );
}

const leadsOn = (day: string) => `/leads?from=${day}&to=${day}`;

/** 14.1 · the smaller dashboard of a role: my numbers today, my leads by stage, my month and quarter, my KPIs. */
function RoleDashboard() {
  const t = useTranslations("dashboard.mine");
  const { data: d } = useMyDashboard(true);
  const { can, me } = useMe();
  const card = useHomePart(); // client 16/12 (Nancy): each card is a part of «home»; a closed one isn't there (nor its data)
  const roles = me?.roles ?? [];
  const router = useRouter();
  const [shown] = useMoneyShown();
  const leads = can("leads");
  if (!d) return <Empty text={t("loading")} icon="clock" />;
  return (
    <>
      {card("dashMine") && <Hero sub={t(leads ? "sub" : "financeSub")} slim={!leads} />}
      {/* client 14/12: Rahma's dashboard starts with the running campaigns and the old-vs-new comparison */}
      {roles.includes("marketing") && can("marketing") && card("dashMarketing") && <CampaignsOverview />}
      {/* client 3/12: finance has no leads — its dashboard is the money (safes, P&L, what waits), not empty lead tiles */}
      {!leads && can("finance") && card("dashMoney") && <FinanceDashboard go={(tab) => router.push(`/finance?tab=${tab}`)} />}
      {leads && card("dashLeads") && <><div className="kpis">
        <Tile label={t("leads")} value={num(d.today.leads)} icon="users" href={leadsOn(d.day)} />
        <Tile label={t("visits")} value={num(d.today.visits)} icon="pin" />
        <Tile label={t("meetings")} value={num(d.today.meetings)} icon="users" />
      </div>
      <div className="cols">
        <Stages stages={d.stages} title={t("stages")} />
        {d.targets && <Card title={t("targets")} icon="trend">
          <div style={{ display: "grid", gap: 18 }}>
            <Goal label={t("month")} bar={d.targets.month} />
            <Goal label={t("quarter")} bar={d.targets.quarter} />
          </div>
        </Card>}
      </div></>}
      {/* client 14/12 · Manar: a summary of the whole inventory on her dashboard */}
      {seesInventoryTiles(roles) && card("dashInventory") && <InventoryOverview />}
      {card("dashMine") && <MyKpisCard />}
      {/* finance, client 2/12: the Seats sheet's dates on the accountant's own page too, money behind the eye */}
      {can("sheets_accounts") && card("dashSeats") && <MoneyShown value={shown}><MoneyCell><SeatsDueCard /></MoneyCell></MoneyShown>}
    </>
  );
}
