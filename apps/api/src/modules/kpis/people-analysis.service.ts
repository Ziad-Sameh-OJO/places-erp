import { Injectable, NotFoundException } from "@nestjs/common";
import type { AnalysisMonth, AnalysisPerson, EmployeeAnalysis, PeopleAnalysisQuery } from "@places/contracts";
import { analysisMonths, attendanceSummary, dayStart, localDate, quarterOfMonth, targetPercent, tasksSummary, toDecimal, workingMinutesBetween } from "@places/domain";
import { BusinessTimeService } from "../../core/business-time/business-time.service";
import type { CurrentUser } from "../../core/auth/current-user.decorator";
import { KpisService } from "./kpis.service";
import { TargetsService } from "./targets.service";
import { PeopleAnalysisRepository } from "./people-analysis.repository";

const NO_PERSON = "الموظف ده مش موجود أو مش من حقك تشوفه";
const SETTLED = ["Resolved", "Closed"];
const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
const monthOf = (d: Date) => localDate(d).slice(0, 7);

/**
 * Client 17/12 «تحليل الموظفين»: everything the company knows about one employee over a period — attendance, leaves,
 * penalties, tickets, tasks, KPIs; a salesperson's leads and target; a Team Leader's team and one-to-ones — and the
 * months for the chart. The people are the ones whose figures I see in «التقارير والتارجت» (TargetsService.scope).
 */
@Injectable()
export class PeopleAnalysisService {
  constructor(
    private readonly repo: PeopleAnalysisRepository,
    private readonly targets: TargetsService,
    private readonly kpis: KpisService,
    private readonly time: BusinessTimeService,
  ) {}

  async people(me: CurrentUser): Promise<AnalysisPerson[]> {
    return (await this.repo.people(this.targets.scope(me))).map((p) => ({ id: p.id, name: p.name, jobTitle: p.jobTitle, department: p.department, team: p.team, tl: p.teamLeader?.name ?? null }));
  }

  async analysis(me: CurrentUser, id: string, q: PeopleAnalysisQuery, now = new Date()): Promise<EmployeeAnalysis> {
    const cal = await this.time.calendar();
    const today = localDate(now, cal);
    const to = q.to ?? today, from = q.from ?? `${analysisMonths(`${Number(today.slice(0, 4)) - 1}${today.slice(4)}`, today, 6)[0]}-01`;
    const e = await this.repo.person(this.targets.scope(me), id);
    if (!e) throw new NotFoundException(NO_PERSON);
    const r = { from: dayStart(from, cal), to: dayStart(nextDay(to), cal), fromDay: new Date(`${from}T00:00:00Z`), toDay: new Date(`${to}T00:00:00Z`) };
    const months = analysisMonths(from, to);
    const sales = e.user.roles.some((x) => x.role.key === "sales");
    const memberIds = e.teamMembers.map((m) => m.id);
    const [[attendance, leaves, penalties, warnings, opened, handled, openNow, tasks, calls, visits], salesRows, figures, oneOnOnes, scores, teamFigures] = await Promise.all([
      this.repo.records(e, r),
      sales ? this.repo.sales(e.id, r) : null,
      sales ? this.targets.monthFigures(e.id, months) : null,
      this.repo.oneOnOnes(memberIds, r),
      Promise.all([...new Set(months.map(quarterOfMonth))].map((quarter) => this.kpis.teamScores([e.id], quarter).then((s) => ({ quarter, score: s.cards[0]?.score ?? null })))),
      memberIds.length ? Promise.all(memberIds.map((m) => this.targets.monthFigures(m, months))) : null,
    ]);
    const kpiOf = new Map(scores.map((s) => [s.quarter, s.score]));
    const replies = handled.filter((t) => t.firstReplyAt).map((t) => workingMinutesBetween(t.createdAt, t.firstReplyAt!, cal));
    const byType = new Map<string, number>();
    for (const l of leaves) byType.set(l.type, (byType.get(l.type) ?? 0) + l.days);
    const att = (m: string) => attendanceSummary(attendance.filter((a) => a.day.toISOString().slice(0, 7) === m).map((a) => ({ kind: a.kind, lateMinutes: a.lateMinutes, deduction: Number(a.deduction) })));
    const pct = (goal: number, got: number) => (goal > 0 ? Math.round(targetPercent(got, goal) * 10) / 10 : null);
    const sum = (k: "goal" | "achieved" | "transactions") => (figures ?? []).reduce((s, f) => s + f[k], 0);
    const monthsOut: AnalysisMonth[] = months.map((m) => {
      const f = figures?.find((x) => x.month === m), a = att(m);
      return {
        month: m, absent: a.absent, late: a.late,
        tasksDone: tasks.filter((t) => t.status === "done" && t.doneAt && monthOf(t.doneAt) === m).length,
        calls: calls.filter((c) => monthOf(c.at) === m).length, showings: visits.filter((v) => v.kind === "visit" && monthOf(v.at) === m).length,
        percent: f ? pct(f.goal, f.achieved) : null, kpi: kpiOf.get(quarterOfMonth(m)) ?? null,
      };
    });
    const acts = (kind: string) => (salesRows?.[3] ?? []).filter((x) => x.kind.toLowerCase() === kind).reduce((n, x) => n + x._count._all, 0);
    const teamGoal = (teamFigures ?? []).flat().reduce((s, f) => s + (f?.goal ?? 0), 0), teamGot = (teamFigures ?? []).flat().reduce((s, f) => s + (f?.achieved ?? 0), 0);
    const out: EmployeeAnalysis = {
      person: {
        id: e.id, name: e.name, jobTitle: e.jobTitle, department: e.department, team: e.team, tl: e.teamLeader?.name ?? null, manager: e.manager?.name ?? null,
        joinedAt: e.joinedAt ? e.joinedAt.toISOString().slice(0, 10) : null, sales, leadsTeam: memberIds.length > 0,
      },
      from, to,
      attendance: attendanceSummary(attendance.map((a) => ({ kind: a.kind, lateMinutes: a.lateMinutes, deduction: Number(a.deduction) }))),
      leaves: { days: leaves.reduce((n, l) => n + l.days, 0), requests: leaves.length, balance: e.leaveBalance, byType: [...byType].map(([type, days]) => ({ type, days })) },
      discipline: { penalties, warnings },
      tickets: { opened, handled: handled.length, settled: handled.filter((t) => SETTLED.includes(t.status)).length, open: openNow, avgReplyMinutes: replies.length ? Math.round(replies.reduce((a, b) => a + b, 0) / replies.length) : null },
      tasks: tasksSummary(tasks.map((t) => ({ status: t.status, dueOn: t.dueOn.toISOString().slice(0, 10), doneAt: t.doneAt ? localDate(t.doneAt, cal) : null })), today),
      kpi: scores.flatMap((s) => (s.score === null ? [] : [{ quarter: s.quarter, score: s.score }])),
      sales: salesRows ? {
        leadsNow: salesRows[0].map((x) => ({ stage: x.stage, count: x._count._all })).sort((a, b) => b.count - a.count), leadsNew: salesRows[1],
        calls: calls.length, showings: visits.filter((v) => v.kind === "visit").length, meetings: visits.filter((v) => v.kind === "meeting").length,
        transactions: sum("transactions"), goal: toDecimal(sum("goal")), achieved: toDecimal(sum("achieved")), percent: pct(sum("goal"), sum("achieved")),
        units: salesRows[2], farming: acts("farming"), approach: acts("approach"),
      } : null,
      team: memberIds.length ? {
        members: e.teamMembers.map((m) => {
          const mine = oneOnOnes.filter((o) => o.employeeId === m.id);
          return { id: m.id, name: m.name, oneOnOnes: mine.length, lastOneOnOne: mine[0] ? mine[0].heldOn.toISOString().slice(0, 10) : null };
        }),
        oneOnOnes: oneOnOnes.length, percent: pct(teamGoal, teamGot),
      } : null,
      months: monthsOut,
    };
    return hide(out, me.fields.hidden("reports"));
  }
}

/** M-09 «التقارير والتارجت»'s fields: the target money (and the % it gives), the KPI scores. */
function hide(v: EmployeeAnalysis, h: ReadonlySet<string>): EmployeeAnalysis {
  if (!h.size) return v;
  const noPct = h.has("value") || h.has("achieved"), noKpi = h.has("kpi");
  return {
    ...v,
    kpi: noKpi ? [] : v.kpi,
    sales: v.sales && { ...v.sales, goal: h.has("value") ? "" : v.sales.goal, achieved: h.has("achieved") ? "" : v.sales.achieved, percent: noPct ? null : v.sales.percent },
    team: v.team && { ...v.team, percent: noPct ? null : v.team.percent },
    months: v.months.map((m) => ({ ...m, percent: noPct ? null : m.percent, kpi: noKpi ? null : m.kpi })),
  };
}
