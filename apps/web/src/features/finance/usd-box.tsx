"use client";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { UsdBoxView } from "@places/contracts";
import { localDate } from "@places/domain";
import { Card, Chip, DateInput, Field, Icon, Table, onFormSubmit, useAction } from "@/components/ui";
import { api } from "@/lib/api";
import { moneyIn } from "@/lib/format";
import { useFields, useMe } from "@/lib/me";
import { useRefreshFinance } from "./use-finance";

/** «خزنة الدولار» (client 29/11): the company's dollars the accountant keeps, in and out; its balance shows on the owners' dashboard. */
export function UsdBox() {
  const t = useTranslations("finance.usd");
  const { can } = useMe();
  const fields = useFields("finance");
  const run = useAction();
  const refresh = useRefreshFinance();
  const q = useQuery({ queryKey: ["finance", "usd"], queryFn: () => api.get<UsdBoxView>("/finance/usd") });
  if (!q.data) return null;
  const today = localDate(new Date());
  const add = onFormSubmit(async (d) => run(async () => {
    await api.post("/finance/usd", { date: d.get("date"), direction: d.get("direction"), amount: d.get("amount"), note: d.get("note") });
    await refresh();
  }, t("added")));
  return (
    <Card title={t("title")} icon="wallet" sub={t("sub")} extra={<b className="num">{moneyIn(q.data.balance, "USD")}</b>}>
      <Table head={[t("date"), t("type"), t("note"), t("amount"), t("by")]} empty={t("empty")}
        rows={q.data.moves.map((m) => [m.date, <Chip key="d" tone={m.direction === "in" ? "ok" : "bad"}>{t(m.direction)}</Chip>, m.note, <b key="a" className="num">{moneyIn(m.amount, "USD")}</b>, m.by])} />
      {can("finance", "create") && fields.edits("amount") && (
        <form className="grid" onSubmit={add}>
          <Field label={t("date")} req><DateInput name="date" defaultValue={today} max={today} required /></Field>
          <Field label={t("type")} req><select name="direction" defaultValue="in"><option value="in">{t("in")}</option><option value="out">{t("out")}</option></select></Field>
          <Field label={t("amount")} req><input name="amount" inputMode="decimal" pattern="\d+(\.\d{1,2})?" required /></Field>
          <Field label={t("note")} req><input name="note" required minLength={2} maxLength={200} /></Field>
          <div className="row end wide"><button className="btn" disabled={run.busy}><Icon name="plus" />{t("add")}</button></div>
        </form>
      )}
    </Card>
  );
}
