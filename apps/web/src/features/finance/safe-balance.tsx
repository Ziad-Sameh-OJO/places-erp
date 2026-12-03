"use client";
import { USD_SAFE_ACCOUNT } from "@places/domain";
import { useTranslations } from "next-intl";
import { moneyIn } from "@/lib/format";
import { money } from "./money";
import { useChart } from "./use-finance";

/**
 * Client 2/12 (Ahmed Ashraf): «خزنة الدولار» (11106) reads in dollars — its USD balance (Σ in − out, the chart's `usd`)
 * first, the pounds book value small beside it. Totals in pounds keep adding the book value: dollars never join pounds.
 * A hidden amount (M-09, "") stays «—».
 */
export function useSafeBalance() {
  const t = useTranslations("finance");
  const usd = useChart().data?.roots.flatMap(function find(n): string[] { return n.code === USD_SAFE_ACCOUNT ? [n.usd ?? "0"] : n.children.flatMap(find); })[0];
  const isUsd = (code: string, balance: string) => code === USD_SAFE_ACCOUNT && usd !== undefined && balance !== "";
  return {
    /** The USD safe's balance in dollars, once the chart has loaded. */
    usd,
    /** For an <option>'s text. */
    text: (a: { code: string; balance: string }) => (isUsd(a.code, a.balance) ? `${moneyIn(usd!, "USD")} (${t("usd.bookValue", { amount: money(a.balance) })})` : money(a.balance)),
    /** Dollars in bold, the book value small. */
    node: (a: { code: string; balance: string }) => (isUsd(a.code, a.balance)
      ? <span><b className="num">{moneyIn(usd!, "USD")}</b> <small className="hint num">{t("usd.bookValue", { amount: money(a.balance) })}</small></span>
      : <b className="num">{money(a.balance)}</b>),
  };
}
