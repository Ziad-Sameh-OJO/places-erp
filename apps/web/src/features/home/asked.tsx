"use client";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { TaskRow } from "@places/contracts";
import { api } from "@/lib/api";
import { ago } from "@/lib/format";
import { useMe } from "@/lib/me";
import { serverText } from "@/lib/server-text";
import { Card, Chip, Empty } from "@/components/ui";
import { NotifText } from "@/components/bell";

interface Asked { id: string; text: string; link: string | null; event: string | null; readAt: string | null; createdAt: string }

/**
 * client 14/12 «أي تاسك يجيلي … يظهر لي خانة كده»: what people asked this person for (a task from Nancy, a design for
 * a Done Deal, a document to prepare…), in its own box beside the day's work, apart from the bell. Its key starts with
 * «notifications», so the bell's live stream refreshes it the moment a request comes in.
 */
export function AskedCard() {
  const t = useTranslations("pages.home.asked");
  const q = useQuery({ queryKey: ["notifications", "asked"], queryFn: () => api.get<Asked[]>("/notifications/asked"), refetchInterval: 5 * 60_000 });
  const items = q.data ?? [];
  const fresh = items.filter((n) => !n.readAt).length;
  return (
    <Card title={t("title")} icon="bell" sub={t("sub")} extra={fresh ? <Chip tone="bad">{t("new", { count: fresh })}</Chip> : undefined}>
      {!items.length ? <Empty text={t("empty")} icon="check" />
        : <div className="timeline" style={{ maxHeight: 360, overflowY: "auto" }}>{items.map((n) => (
          <div key={n.id} style={n.readAt ? undefined : { fontWeight: 600 }}><NotifText n={n} /><small>{ago(n.createdAt)}</small></div>
        ))}</div>}
    </Card>
  );
}

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });

/**
 * client 14/12: the photographer's shoots for today (the ones Manar or Randa set him), where and at what time, on the
 * side of the marketing manager's home page. Only what the tasks list already shows her (4.16: the unit's code and the
 * notes), so no extra access.
 */
export function ShootsToday() {
  const t = useTranslations("pages.home.shoots");
  const { me, can } = useMe();
  const marketing = !!me?.roles.includes("marketing");
  const q = useQuery({ queryKey: ["tasks", "shoots"], queryFn: () => api.get<TaskRow[]>("/tasks?kind=photo"), enabled: !!me && can("tasks", "view"), refetchInterval: 5 * 60_000 });
  const day = today();
  const shoots = (q.data ?? []).filter((x) => x.dueOn === day && x.status !== "done")
    .sort((a, b) => (a.dueTime ?? "99").localeCompare(b.dueTime ?? "99"));
  if (!shoots.length && !marketing) return null;
  return (
    <Card title={t("title")} icon="calendar" sub={t("sub")}>
      {!shoots.length ? <Empty text={t("empty")} icon="calendar" />
        : <div className="timeline">{shoots.map((x) => (
          <div key={x.id}>
            <span><b className="num">{x.dueTime ?? t("anyTime")}</b> · {x.to.name} · <bdi className="mono">{x.unit?.code ?? serverText(x.title ?? "")}</bdi>
              {x.status === "progress" && <> <Chip tone="ok">{t("onIt")}</Chip></>}</span>
            {x.note && <small>{x.note}</small>}
          </div>
        ))}</div>}
    </Card>
  );
}
