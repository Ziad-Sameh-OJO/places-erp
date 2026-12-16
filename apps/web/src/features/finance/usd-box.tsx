"use client";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { UsdBoxView } from "@places/contracts";
import { localDate, USD_SAFE_ACCOUNT } from "@places/domain";
import { Card, Chip, DateInput, Field, Icon, Table, onFormSubmit, useAction, MoneyInput } from "@/components/ui";
import { api } from "@/lib/api";
import { moneyIn } from "@/lib/format";
import { useFields, useMe } from "@/lib/me";
import { serverText } from "@/lib/server-text";
import { money } from "./money";
import { flatten, SYSTEM_CODES, useChart, useRefreshFinance, useAccountLabel } from "./use-finance";

/**
 * «خزنة الدولار» (client 29/11 · 2/12): account 11106. Every movement is in dollars at the day's rate and posts its
 * pounds against the account picked here (the main safe when buying dollars, a revenue or client when collecting, an
 * expense when paying); its dollar balance shows on the owners' dashboard.
 */
export function UsdBox() {
  const t = useTranslations("finance");
  const label = useAccountLabel(1);
  const { can, part } = useMe();
  const fields = useFields("finance");
  const run = useAction();
  const refresh = useRefreshFinance();
  const q = useQuery({ queryKey: ["finance", "usd"], queryFn: () => api.get<UsdBoxView>("/finance/usd") });
  const chart = useChart();
  if (!q.data) return null;
  const today = localDate(new Date());
  const counters = chart.data ? flatten(chart.data.roots).filter(({ leaf, node }) => leaf && !SYSTEM_CODES.has(node.code) && node.code !== USD_SAFE_ACCOUNT) : [];
  const add = onFormSubmit(async (d) => run(async () => {
    await api.post("/finance/usd", { date: d.get("date"), direction: d.get("direction"), amount: d.get("amount"), rate: d.get("rate"), counterId: d.get("counterId"), note: d.get("note") });
    await refresh();
  }, t("usd.added")));
  return (
    <Card title={t("usd.title")} icon="wallet" sub={t("usd.sub")} extra={<b className="num">{moneyIn(q.data.balance, "USD")}</b>}>
      <Table head={[t("usd.date"), t("usd.type"), t("usd.note"), t("usd.amount"), t("usd.rate"), t("usd.egp"), t("usd.counter"), t("usd.by")]} empty={t("usd.empty")}
        rows={q.data.moves.map((m) => [m.date, <Chip key="d" tone={m.direction === "in" ? "ok" : "bad"}>{t(`usd.${m.direction}`)}</Chip>, m.note, <b key="a" className="num">{moneyIn(m.amount, "USD")}</b>,
          <span key="r" className="num">{m.rate ?? "—"}</span>, <span key="e" className="num">{m.egp ? money(m.egp) : "—"}</span>, m.counter ? `${serverText(m.counter)}${m.entry ? ` · ${m.entry}` : ""}` : "—", m.by])} />
      {can("finance", "create") && part("finance", "btnMoves") && fields.edits("amount") && (
        <form className="grid" onSubmit={add}>
          <Field label={t("usd.date")} req><DateInput name="date" defaultValue={today} max={today} required /></Field>
          <Field label={t("usd.type")} req><select name="direction" defaultValue="in"><option value="in">{t("usd.in")}</option><option value="out">{t("usd.out")}</option></select></Field>
          <Field label={t("usd.amount")} req><MoneyInput name="amount" required /></Field>
          <Field label={t("usd.rate")} req><input name="rate" inputMode="decimal" pattern="\d{1,6}(\.\d{1,4})?" required /></Field>
          <Field label={t("usd.counter")} req wide>
            <select name="counterId" required defaultValue=""><option value="" disabled>{t("common.choose")}</option>{counters.map(({ node }) => <option key={node.id} value={node.id}>{label(node)}</option>)}</select>
          </Field>
          <Field label={t("usd.note")} req><input name="note" required minLength={2} maxLength={200} /></Field>
          <div className="row end wide"><button className="btn" disabled={run.busy}><Icon name="plus" />{t("usd.add")}</button></div>
        </form>
      )}
    </Card>
  );
}
