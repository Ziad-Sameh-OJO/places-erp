"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { SeatDueView } from "@places/contracts";
import { Card, Chip } from "@/components/ui";
import { api } from "@/lib/api";
import { fullDay, money } from "@/lib/format";
import { useMoneyMask } from "./money-mask";

/**
 * finance, client 2/12 «مواعيد Seats»: what's coming up in the Seats sheet (Seats stays off Places' accounts), on the
 * Places dashboard of whoever may open that sheet: a «Seats» chip, what's due, the row, the day and how far it is.
 */
export function SeatsDueCard() {
  const t = useTranslations("dashboard.seatsDue");
  const hide = useMoneyMask();
  const q = useQuery({ queryKey: ["sheets", "accounts", "due"], queryFn: () => api.get<SeatDueView[]>("/sheets/accounts/due") });
  const what = (i: SeatDueView) => {
    if (i.kind === "other") return i.column;
    if (i.kind === "contractEnd") return t("contractEnd");
    return i.amount ? t(i.kind, { amount: hide(money(i.amount)) }) : t(`${i.kind}No`);
  };
  const items = q.data ?? [];
  return (
    <Card title={t("title")} sub={t("sub")} icon="calendar" extra={<Link href="/sheets" className="total-a">{t("open")}</Link>}>
      {!items.length ? <p className="hint">{t("none")}</p> : (
        <div className="attn-list dash-scroll">
          {items.map((i) => (
            <Link key={`${i.rowId}-${i.columnId}-${i.dueOn}`} href="/sheets" className="acct">
              <Chip tone="info">Seats</Chip>
              <span className="spacer">{what(i)} · {i.label}{i.kind !== "other" && <small> · {i.column}</small>}<small>{fullDay(i.dueOn)}</small></span>
              <Chip tone={i.daysLeft < 0 ? "bad" : i.daysLeft === 0 ? "warn" : ""}>{i.daysLeft < 0 ? t("late") : i.daysLeft === 0 ? t("today") : t("left", { n: i.daysLeft })}</Chip>
            </Link>
          ))}
        </div>
      )}
    </Card>
  );
}
