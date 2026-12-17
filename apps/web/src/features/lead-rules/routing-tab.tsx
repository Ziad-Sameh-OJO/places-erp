"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { RoutingView } from "@places/contracts";
import { Avatar, Card, Chip, Empty, Note, Tick, useAction } from "@/components/ui";
import { api } from "@/lib/api";
import { num } from "@/lib/format";
import { RotationCard } from "./rotation-card";
import { serverText } from "@/lib/server-text";

/**
 * Demo «إعدادات توزيع المناطق» (1.12): areas × salespeople. A tick puts the salesperson in that area's rotation
 * (M-01 Q1); every tick saves at once and is audited. Beside it, today's order by fingerprint (1.23).
 */
export function RoutingTab({ editable }: { editable: boolean }) {
  const t = useTranslations("leadRules.routing");
  const qc = useQueryClient();
  const run = useAction();
  const q = useQuery({ queryKey: ["routing"], queryFn: () => api.get<RoutingView>("/leads/routing") });
  if (q.error) return <Note kind="warn">{q.error.message}</Note>;
  if (!q.data) return <p className="hint">{t("loading")}</p>;
  const { areas, salespeople, routing, lines } = q.data;
  // client 17/12: a sale team and a rent team — a Rent lead goes to the rent people, the rest to the sale people
  const setLine = (employeeId: string, line: string) => void run(async () => {
    qc.setQueryData(["routing"], await api.put<RoutingView>("/leads/routing/line", { employeeId, line }));
  }, t("saved"));
  const tick = (area: string, employeeId: string, on: boolean) => void run(async () => {
    // the answer is the whole table as saved, so quick ticks never show a stale state
    qc.setQueryData(["routing"], await api.put<RoutingView>("/leads/routing", { area, employeeId, on }));
  }, t("saved"));
  return (
    <>
      {!editable && <Note>{t("viewOnly")}</Note>}
      <div className="cols wide">
      <Card title={t("title")} icon="route" sub={t("sub")} extra={editable ? undefined : <Chip plain>{t("viewOnlyChip")}</Chip>}>
        {!areas.length || !salespeople.length ? <Empty text={t("empty")} /> : (
          <div className="tbl-wrap area-routing">{/* client 14/12: the area column and the names stay in sight while scrolling */}
            <table>
              <thead>
                <tr>
                  <th>Area</th>
                  {salespeople.map((s) => <th key={s.id} title={s.name}><span className="who"><Avatar id={s.id} name={s.name} sm /><span>{s.name.split(" ").slice(0, 2).join(" ")}</span>{/* two words: six columns read «أحمد» with the first name alone */}</span></th>)}
                </tr>
              </thead>
              <tbody>
                <tr className="line-row">
                  <td><b>{t("line")}</b><span className="sub">{t("lineHint")}</span></td>
                  {salespeople.map((s) => (
                    <td key={s.id}>
                      <select value={lines[s.id] ?? "both"} disabled={!editable} aria-label={`${t("line")} · ${s.name}`} onChange={(e) => setLine(s.id, e.target.value)}>
                        <option value="both">{t("lineBoth")}</option><option value="sale">{t("lineSale")}</option><option value="rent">{t("lineRent")}</option>
                      </select>
                    </td>
                  ))}
                </tr>
                {areas.map((a) => (
                  <tr key={a}>
                    <td><b>{serverText(a)}</b><span className="sub num">{t("salesCount", { n: num((routing[a] ?? []).length) })}</span></td>
                    {salespeople.map((s) => (
                      <td key={s.id}>
                        <Tick checked={(routing[a] ?? []).includes(s.id)} disabled={!editable} label={`${serverText(a)} · ${s.name}`} onChange={(on) => tick(a, s.id, on)} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="hint">{t("hint")}</p>
      </Card>
      <div className="stack"><RotationCard editable={editable} /></div>
      </div>
    </>
  );
}
