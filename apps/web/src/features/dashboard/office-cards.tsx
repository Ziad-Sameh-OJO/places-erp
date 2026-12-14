"use client";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { FieldList, OfficeDashboard } from "@places/contracts";
import { ATTENDANCE_MARKS, type AttendanceMark } from "@places/domain";
import { Card, Chip } from "@/components/ui";
import { dateLocale, num } from "@/lib/format";
import { serverText } from "@/lib/server-text";
import { MultiPick } from "@/features/leads/multi-pick";
import type { InboxLine } from "@/components/inbox";
import { line as todayLine } from "@/features/home/today";
import { toLine as leadLine } from "@/features/leads/today";

/** client 2/12 «Nancy Dashboard»: the Office Manager's own cards on the owners' page. */
const MARK_TONE: Record<AttendanceMark, "ok" | "warn" | "bad" | "info" | ""> = {
  present: "ok", late: "bad", excuse: "warn", visit: "info", outside: "info", forgot: "warn", leave: "info", off: "", absent: "bad", notYet: "",
};
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString(dateLocale(), { timeZone: "Africa/Cairo", hour: "numeric", minute: "2-digit" });

/** «حضور النهارده»: a count per mark on top, then every person: name, the time they came, their mark. */
export function AttendanceCard({ a }: { a: OfficeDashboard["attendance"] }) {
  const t = useTranslations("dashboard.office.attendance");
  const marks = ATTENDANCE_MARKS.filter((m) => a.people.some((p) => p.mark === m));
  return (
    <Card title={t("title")} {...(a.working ? {} : { sub: t("holiday") })} icon="fingerprint" extra={<Link href="/hr?tab=att" className="total-a">{t("open")}</Link>}>
      <div className="row" role="group" aria-label={t("totals")}>
        {marks.map((m) => <Chip key={m} tone={MARK_TONE[m]}>{t(`marks.${m}`)} {num(a.people.filter((p) => p.mark === m).length)}</Chip>)}
      </div>
      {!a.people.length ? <p className="hint">{t("none")}</p> : (
        // client 10/12 (Nancy): names one under another with the time each came, not a box per person. Whoever came is
        // listed first, by the time they came; the rest keep the server's order.
        <ul className="att-list">
          {[...a.people].sort((x, y) => (x.checkIn ? 0 : 1) - (y.checkIn ? 0 : 1) || (x.checkIn && y.checkIn ? x.checkIn.localeCompare(y.checkIn) : 0)).map((p) => (
            <li key={p.employeeId} className={`m-${p.mark}`} title={p.department}>
              <b>{p.name}</b>
              <span className="num">{p.checkIn ? hhmm(p.checkIn) : "—"}</span>
              <small className={`att-mark ${MARK_TONE[p.mark]}`}>{p.mark === "late" && p.lateMinutes ? t("lateBy", { minutes: p.lateMinutes }) : t(`marks.${p.mark}`)}</small>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/**
 * «Team tasks»: a box per back-office person (the ones picked, everyone when none): name and KPI % this quarter, their
 * tasks and tickets today (done or not), and «اللوجز» — what they did in the system today, newest first.
 */
export function TeamTasksCard({ team, picked, onPick }: { team: OfficeDashboard["team"]; picked: string[]; onPick: (ids: string[]) => void }) {
  const t = useTranslations("dashboard.office.team"), th = useTranslations("pages.home.today"), tl = useTranslations("leads");
  const shown = picked.length ? team.filter((p) => picked.includes(p.userId)) : team;
  // client 14/12: what waits on them — approvals and tasks — worded as on their own «مهامي النهارده», the late first;
  // then today's tasks and tickets their home doesn't list (the ones done today)
  const waitingOf = (p: (typeof team)[number]): InboxLine[] => [
    ...p.waiting.leads.map((x) => leadLine(x, tl)), ...p.waiting.today.map((x) => todayLine(x, th)),
    ...(p.waiting.duplicates ? [{ key: "dups", tone: "warn" as const, icon: "users" as const, title: t("duplicates", { n: p.waiting.duplicates }), sub: "", href: "/leads", button: "" }] : []),
  ].sort((a, b) => Number(b.tone === "bad") - Number(a.tone === "bad"));
  return (
    <Card title={t("title")} icon="check"
      extra={<MultiPick label={t("filter")} all={t("everyone")} picked={picked.filter((id) => team.some((p) => p.userId === id)).join(",")}
        options={team.map((p) => ({ id: p.userId, name: p.name }))} onChange={(v) => onPick(v ? v.split(",") : [])} />}>
      {!shown.length ? <p className="hint">{t("none")}</p> : (
        <div className="team-grid">
          {shown.map((p) => (
            <div key={p.userId} className="team-box">
              <div className="row"><b className="spacer">{p.name}</b><Chip tone={p.kpi == null ? "" : p.kpi >= 80 ? "ok" : p.kpi >= 50 ? "warn" : "bad"}>{t("kpi", { pct: p.kpi == null ? "—" : `${Math.round(p.kpi)}%` })}</Chip></div>
              {(() => {
                const waits = waitingOf(p), listed = new Set([...p.waiting.today.map((x) => x.id)]);
                const rest = p.tasks.filter((x) => x.done || !listed.has(x.id)), open = waits.length + rest.filter((x) => !x.done).length;
                return (
                  <div className="team-half">
                    <small className="hint">{t("tasks", { n: num(open) })}</small>
                    {waits.map((x) => (
                      <Link key={x.key} href={x.href} className="acct">
                        <span aria-hidden>○</span><span className="spacer">{x.title}{x.sub && <small> · {x.sub}</small>}</span>
                        <Chip tone={x.tone === "bad" ? "bad" : "warn"}>{t(x.tone === "bad" ? "late" : "open")}</Chip>
                      </Link>
                    ))}
                    {rest.map((x) => (
                      <Link key={x.id} href={x.href} className="acct">
                        <span aria-hidden>{x.done ? "✓" : "○"}</span><span className="spacer">{x.text}</span>
                        <Chip tone={x.done ? "ok" : x.late ? "bad" : "warn"}>{t(x.done ? "done" : x.late ? "late" : "open")}</Chip>
                      </Link>
                    ))}
                    {!waits.length && !rest.length && <small className="hint">{t("noTasks")}</small>}
                  </div>
                );
              })()}
              {/* client 10/12 (Nancy): every ticket or request still open — what waits on them, then what they sent */}
              <div className="team-half">
                <small className="hint">{t("requests", { n: num(p.requests.length) })}</small>
                {p.requests.length ? p.requests.map((x) => (
                  <Link key={`${x.kind}-${x.id}`} href={x.href} className="acct">
                    <Chip tone={x.on ? "warn" : "info"}>{t(`kinds.${x.kind}`)}</Chip>
                    <span className="spacer">{x.ref}</span>
                    <small className="hint">{t(x.on ? "waitsOn" : "sent")}</small>
                  </Link>
                )) : <small className="hint">{t("noRequests")}</small>}
              </div>
              <div className="team-half">
                <small className="hint">{t("logs")}</small>
                {p.logs.length ? p.logs.map((l, i) => (
                  <div key={`${l.at}-${i}`} className="acct">
                    <span className="hint num">{hhmm(l.at)}</span>
                    <span className="spacer">{serverText(l.verb)} {serverText(l.noun)}{l.ref && <small> · {l.ref}</small>}</span>
                  </div>
                )) : <small className="hint">{t("noLogs")}</small>}
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

/** «Showings 7»: the period's list instead of a number — time · salesperson · company (Farming: the place); a line opens its lead. */
export function FieldListCard({ kind, list, multiDay }: { kind: "visits" | "meetings" | "farming"; list: FieldList; multiDay: boolean }) {
  const t = useTranslations("dashboard.office.field");
  const when = (iso: string) => (multiDay ? new Date(iso).toLocaleString(dateLocale(), { timeZone: "Africa/Cairo", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : hhmm(iso));
  return (
    <Card title={`${t(kind)} ${num(list.count)}`} icon={kind === "farming" ? "route" : kind === "visits" ? "pin" : "users"}>
      {list.items.length ? (
        <div className="attn-list dash-scroll">
          {list.items.map((x) => {
            // client 10/12: Pending until the salesperson presses Done
            const body = <><span className="hint num">{when(x.at)}</span><span className="spacer">{x.who}<small>{x.what}</small></span>
              {x.status && <Chip tone={x.status === "done" ? "ok" : "warn"}>{t(x.status)}</Chip>}</>;
            return x.href ? <Link key={x.id} href={x.href} className="acct">{body}</Link> : <div key={x.id} className="acct">{body}</div>;
          })}
          {list.count > list.items.length && <p className="hint">{t("more", { n: num(list.count - list.items.length) })}</p>}
        </div>
      ) : <p className="hint">{t("none")}</p>}
    </Card>
  );
}
