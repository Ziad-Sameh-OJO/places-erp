"use client";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { AnalysisMonth, AnalysisPerson, EmployeeAnalysis } from "@places/contracts";
import { stageLabel } from "@places/domain";
import { KpiTile } from "@/components/blocks";
import { Avatar, Card, Chip, DateInput, Empty, Icon, Note, Table } from "@/components/ui";
import { api } from "@/lib/api";
import { day, money, num } from "@/lib/format";
import { serverText } from "@/lib/server-text";

/** The chart's two series: the default palette's first two categorical slots (validated, dataviz references/palette.md). */
const S1 = "#257de0", S2 = "#f47230";
const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v)}%`);
/** «NO_ANSWER» → «No Answer» (a Visit is a «Showing», as everywhere). */
const stageName = (s: string) => stageLabel(s.toLowerCase().split("_").map((w) => w[0]!.toUpperCase() + w.slice(1)).join(" "));

/**
 * Client 17/12 «تحليل الموظفين»: pick an employee (the people whose figures I see) and a period, and see everything
 * about him — attendance, leaves, penalties, tickets, tasks, KPIs; a salesperson's leads and target; a Team Leader's
 * team and one-to-ones — and how his numbers go up or down month by month.
 */
export function PeopleAnalysis() {
  const t = useTranslations("reports.people");
  const people = useQuery({ queryKey: ["reports", "people"], queryFn: () => api.get<AnalysisPerson[]>("/reports/people") });
  const [q, setQ] = useState("");
  const [id, setId] = useState<string | null>(null);
  const list = useMemo(() => (people.data ?? []).filter((p) => !q || `${p.name} ${p.jobTitle} ${p.department}`.toLowerCase().includes(q.toLowerCase())), [people.data, q]);
  if (id) return <Person id={id} onBack={() => setId(null)} />;
  return (
    <Card title={t("title")} icon="users" sub={t("sub")}>
      <div className="toolbar">
        <label className="search"><Icon name="search" /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("search")} aria-label={t("search")} /></label>
      </div>
      {people.error && <Note kind="warn">{people.error.message}</Note>}
      <Table head={[t("name"), t("job"), t("department"), t("teamCol")]} empty={people.isPending ? t("loading") : t("empty")} onRow={(i) => setId(list[i]!.id)}
        rows={list.map((p) => [
          <span key="n" className="row"><Avatar id={p.id} name={p.name} sm /><b>{p.name}</b></span>, serverText(p.jobTitle), serverText(p.department),
          p.tl ? t("teamOf", { team: p.team ?? "", tl: p.tl }) : "—",
        ])} />
    </Card>
  );
}

function Person({ id, onBack }: { id: string; onBack: () => void }) {
  const t = useTranslations("reports.people");
  const [range, setRange] = useState<{ from?: string; to?: string }>({});
  const qs = new URLSearchParams(Object.entries(range).filter(([, v]) => v) as [string, string][]).toString();
  const q = useQuery({ queryKey: ["reports", "people", id, qs], queryFn: () => api.get<EmployeeAnalysis>(`/reports/people/${id}${qs ? `?${qs}` : ""}`) });
  const a = q.data;
  return (
    <>
      <div className="toolbar">
        <button className="btn ghost sm" onClick={onBack}><Icon name="undo" />{t("back")}</button>
        <label className="date-f"><span>{t("from")}</span><DateInput value={range.from ?? a?.from ?? ""} onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))} /></label>
        <label className="date-f"><span>{t("to")}</span><DateInput value={range.to ?? a?.to ?? ""} onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))} /></label>
      </div>
      {q.error && <Note kind="warn">{q.error.message}</Note>}
      {!a ? !q.error && <Empty text={t("loading")} icon="clock" /> : <Body a={a} />}
    </>
  );
}

function Body({ a }: { a: EmployeeAnalysis }) {
  const t = useTranslations("reports.people");
  const p = a.person, s = a.sales;
  return (
    <>
      <Card>
        <div className="row">
          <Avatar id={p.id} name={p.name} />
          <div className="spacer">
            <b>{p.name}</b>
            <small className="hint">{[serverText(p.jobTitle), serverText(p.department), p.tl ? t("teamOf", { team: p.team ?? "", tl: p.tl }) : null, p.manager ? t("follows", { name: p.manager }) : null, p.joinedAt ? t("joined", { date: day(p.joinedAt) }) : null].filter(Boolean).join(" · ")}</small>
          </div>
          <Chip plain>{t("period", { from: day(a.from), to: day(a.to) })}</Chip>
        </div>
      </Card>

      <h4 className="mini-h">{t("attendance.title")}</h4>
      <div className="kpis">
        <KpiTile label={t("attendance.absent")} value={num(a.attendance.absent)} sub={t("attendance.days", { n: num(a.attendance.days) })} icon="alert" tone={a.attendance.absent ? "bad" : "ok"} />
        <KpiTile label={t("attendance.late")} value={num(a.attendance.late)} sub={t("attendance.minutes", { n: num(a.attendance.lateMinutes) })} icon="clock" tone={a.attendance.late ? "warn" : "ok"} />
        <KpiTile label={t("attendance.excuses")} value={num(a.attendance.excuses)} sub={t("attendance.forgot", { n: num(a.attendance.forgot) })} icon="pin" />
        <KpiTile label={t("attendance.deductions")} value={String(a.attendance.deductionDays)} sub={t("attendance.deductionsSub")} icon="wallet" {...(a.attendance.deductionDays ? { tone: "warn" as const } : {})} />
        <KpiTile label={t("leaves.title")} value={num(a.leaves.days)} sub={t("leaves.sub", { requests: num(a.leaves.requests), balance: num(a.leaves.balance) })} icon="calendar" />
        <KpiTile label={t("discipline.title")} value={num(a.discipline.penalties)} sub={t("discipline.warnings", { n: num(a.discipline.warnings) })} icon="alert" {...(a.discipline.penalties || a.discipline.warnings ? { tone: "bad" as const } : {})} />
      </div>

      <h4 className="mini-h">{t("work.title")}</h4>
      <div className="kpis">
        <KpiTile label={t("work.tasks")} value={`${num(a.tasks.done)} / ${num(a.tasks.assigned)}`} sub={t("work.tasksSub", { onTime: num(a.tasks.onTime), overdue: num(a.tasks.overdue) })} icon="check" tone={a.tasks.overdue ? "warn" : "ok"} />
        <KpiTile label={t("work.tickets")} value={`${num(a.tickets.settled)} / ${num(a.tickets.handled)}`} sub={t("work.ticketsSub", { open: num(a.tickets.open), opened: num(a.tickets.opened) })} icon="ticket" />
        <KpiTile label={t("work.reply")} value={a.tickets.avgReplyMinutes === null ? "—" : t("work.minutes", { n: num(a.tickets.avgReplyMinutes) })} sub={t("work.replySub")} icon="clock" />
        <KpiTile label={t("work.kpi")} value={a.kpi.length ? pct(a.kpi.at(-1)!.score) : "—"} sub={a.kpi.length ? a.kpi.map((k) => `${k.quarter}: ${pct(k.score)}`).join(" · ") : t("work.noKpi")} icon="trend" />
      </div>

      {s && (
        <>
          <h4 className="mini-h">{t("sales.title")}</h4>
          <div className="kpis">
            <KpiTile label={t("sales.target")} value={pct(s.percent)} sub={s.goal ? t("sales.targetSub", { achieved: money(s.achieved), goal: money(s.goal) }) : ""} icon="trend" {...(s.percent === null ? {} : { tone: s.percent >= 70 ? "ok" as const : "warn" as const })} />
            <KpiTile label={t("sales.leadsNew")} value={num(s.leadsNew)} sub={t("sales.leadsNow", { n: num(s.leadsNow.reduce((n, x) => n + x.count, 0)) })} icon="users" />
            <KpiTile label={t("sales.calls")} value={num(s.calls)} sub={t("sales.callsSub")} icon="phone" />
            <KpiTile label={t("sales.showings")} value={num(s.showings)} sub={t("sales.meetings", { n: num(s.meetings) })} icon="pin" />
            <KpiTile label="Transactions" value={num(s.transactions)} sub={t("sales.units", { n: num(s.units) })} icon="handshake" />
            <KpiTile label="Farming / Approach" value={`${num(s.farming)} / ${num(s.approach)}`} sub={t("sales.activitiesSub")} icon="bolt" />
          </div>
          <Card title={t("sales.stages")} icon="layers">
            {s.leadsNow.length ? <div className="row wrap">{s.leadsNow.map((x) => <Chip key={x.stage} plain>{stageName(x.stage)} · <b className="num">{num(x.count)}</b></Chip>)}</div> : <Empty text={t("sales.noLeads")} />}
          </Card>
        </>
      )}

      {a.team && (
        <Card title={t("team.title")} icon="users" sub={t("team.sub", { n: num(a.team.members.length), oneOnOnes: num(a.team.oneOnOnes), pct: pct(a.team.percent) })}>
          <Table head={[t("name"), t("team.oneOnOnes"), t("team.last")]}
            rows={a.team.members.map((m) => [<b key="n">{m.name}</b>, m.oneOnOnes ? num(m.oneOnOnes) : <Chip key="o" tone="warn">{t("team.none")}</Chip>, m.lastOneOnOne ? day(m.lastOneOnOne) : "—"])} />
        </Card>
      )}

      <Card title={t("chart.title")} icon="chart" sub={t("chart.sub")}>
        <LineChart months={a.months} series={[[t("chart.target"), S1, (m) => m.percent], [t("chart.kpi"), S2, (m) => m.kpi]]} unit="%" />
        <BarChart months={a.months} series={[[t("chart.absent"), S1, (m) => m.absent], [t("chart.late"), S2, (m) => m.late]]} />
        <Table head={[t("chart.month"), t("chart.target"), t("chart.kpi"), t("chart.absent"), t("chart.late"), t("chart.tasks"), t("sales.calls"), t("sales.showings")]}
          rows={a.months.map((m) => [m.month, pct(m.percent), pct(m.kpi), num(m.absent), num(m.late), num(m.tasksDone), num(m.calls), num(m.showings)])} />
      </Card>
    </>
  );
}

type Series = [label: string, color: string, value: (m: AnalysisMonth) => number | null];
const W = 640, H = 200, PAD = { l: 36, r: 12, t: 12, b: 28 };

function Legend({ series }: { series: Series[] }) {
  return <ul className="legend row">{series.map(([l, c]) => <li key={l}><i style={{ background: c }} /><span>{l}</span></li>)}</ul>;
}

/** One axis (both series are percentages), 2px lines, ≥8px markers, a hover title per point; months with no figure leave a gap. */
function LineChart({ months, series, unit }: { months: AnalysisMonth[]; series: Series[]; unit: string }) {
  const all = series.flatMap(([, , v]) => months.map(v)).filter((x): x is number => x !== null);
  if (!all.length) return null;
  const max = Math.max(100, ...all), x = (i: number) => PAD.l + (months.length === 1 ? (W - PAD.l - PAD.r) / 2 : (i * (W - PAD.l - PAD.r)) / (months.length - 1)), y = (v: number) => PAD.t + (1 - v / max) * (H - PAD.t - PAD.b);
  return (
    <div className="chart-box">
      <Legend series={series} />
      <svg viewBox={`0 0 ${W} ${H}`} role="img" style={{ width: "100%", height: "auto", direction: "ltr" }}>
        {[0, 50, 100].map((g) => <g key={g}><line x1={PAD.l} x2={W - PAD.r} y1={y(g)} y2={y(g)} stroke="var(--line)" /><text x={PAD.l - 6} y={y(g) + 4} textAnchor="end" fontSize="11" fill="var(--ink-3)">{g}{unit}</text></g>)}
        {months.map((m, i) => <text key={m.month} x={x(i)} y={H - 8} textAnchor="middle" fontSize="11" fill="var(--ink-3)">{m.month.slice(2)}</text>)}
        {series.map(([label, color, v]) => {
          const pts = months.map((m, i) => [i, v(m)] as const);
          const path = pts.reduce((d, [i, val], k) => (val === null ? d : `${d}${k && pts[k - 1]![1] !== null ? "L" : "M"}${x(i).toFixed(1)},${y(val).toFixed(1)}`), "");
          return (
            <g key={label}>
              <path d={path} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" />
              {pts.map(([i, val]) => val === null ? null : <g key={i}><circle cx={x(i)} cy={y(val)} r="4" fill={color} stroke="var(--surface)" strokeWidth="2" /><circle cx={x(i)} cy={y(val)} r="12" fill="transparent"><title>{`${months[i]!.month} · ${label}: ${Math.round(val)}${unit}`}</title></circle></g>)}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/** Grouped bars per month, rounded data-ends on the baseline, a 2px gap between the pair, a hover title per bar. */
function BarChart({ months, series }: { months: AnalysisMonth[]; series: Series[] }) {
  const max = Math.max(1, ...series.flatMap(([, , v]) => months.map((m) => v(m) ?? 0)));
  const band = (W - PAD.l - PAD.r) / Math.max(1, months.length), bw = Math.min(18, (band - 10) / series.length - 2), y = (v: number) => PAD.t + (1 - v / max) * (H - PAD.t - PAD.b);
  return (
    <div className="chart-box">
      <Legend series={series} />
      <svg viewBox={`0 0 ${W} ${H}`} role="img" style={{ width: "100%", height: "auto", direction: "ltr" }}>
        <line x1={PAD.l} x2={W - PAD.r} y1={y(0)} y2={y(0)} stroke="var(--line-2)" />
        <text x={PAD.l - 6} y={y(max) + 4} textAnchor="end" fontSize="11" fill="var(--ink-3)">{max}</text>
        {months.map((m, i) => {
          const cx = PAD.l + band * i + band / 2, start = cx - (series.length * (bw + 2)) / 2;
          return (
            <g key={m.month}>
              <text x={cx} y={H - 8} textAnchor="middle" fontSize="11" fill="var(--ink-3)">{m.month.slice(2)}</text>
              {series.map(([label, color, v], k) => {
                const val = v(m) ?? 0, top = y(val), h = y(0) - top;
                return <rect key={label} x={start + k * (bw + 2)} y={top} width={bw} height={Math.max(0, h)} rx={h > 4 ? 4 : 0} fill={color}><title>{`${m.month} · ${label}: ${val}`}</title></rect>;
              })}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
