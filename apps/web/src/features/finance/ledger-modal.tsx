"use client";
import { useRef } from "react";
import { useTranslations } from "next-intl";
import { Empty, Icon, Modal, Table } from "@/components/ui";
import { money } from "./money";
import { moneyIn } from "@/lib/format";
import { serverText } from "@/lib/server-text";
import { printBlock } from "./print";
import { useLedger, type LedgerRange } from "./use-finance";
import { useSafeBalance } from "./safe-balance";

/** An account's statement (demo «كشف حساب» / «رصيده جه منين»): every line with the running balance, printable. */
export function LedgerModal({ id, range, onClose }: { id: string; range?: LedgerRange; onClose: () => void }) {
  const t = useTranslations("finance");
  const safe = useSafeBalance(); // client 2/12: «خزنة الدولار» in dollars
  const q = useLedger(id, range);
  const ref = useRef<HTMLDivElement>(null);
  const a = q.data?.account;
  const usd = !!q.data?.lines.some((l) => l.usdBalance !== undefined);
  return (
    <Modal title={a ? `${t("ledger.title")} · ${a.code} · ${serverText(a.name)}` : t("ledger.title")} onClose={onClose}>
      {!q.data ? <Empty text={t("common.loading")} icon="clock" /> : (
        <>
          <div ref={ref}>
            <p className="hint">{q.data.account.path.map(serverText).join(t("common.pathSep"))} · {range ? t("ledger.periodMove", { from: range.from, to: range.to ?? t("ledger.today") }) : t("ledger.balanceNow")} {range ? <b className="num">{money(q.data.balance)}</b> : safe.node({ code: q.data.account.code, balance: q.data.balance })}</p>
            {/* client 2/12: «خزنة الدولار» shows each move and the balance after it in dollars, beside the pounds */}
            <Table head={[t("journal.entry"), t("common.date"), t("common.memo"), t("common.debit"), t("common.credit"), t("ledger.balanceAfter"), ...(usd ? [t("ledger.usd"), t("ledger.usdAfter")] : [])]} empty={t("ledger.empty")}
              rows={q.data.lines.map((l) => [l.no, l.date.slice(0, 10), `${serverText(l.nature)}${l.memo ? ` · ${serverText(l.memo)}` : ""}`, Number(l.debit) ? money(l.debit) : "", Number(l.credit) ? money(l.credit) : "", money(l.balance),
                ...(usd ? [Number(l.usd) ? moneyIn(l.usd ?? "0", "USD") : "", moneyIn(l.usdBalance ?? "0", "USD")] : [])])} />
          </div>
          <div className="row end no-print"><button className="btn ghost sm" onClick={() => printBlock(ref.current)}><Icon name="file" />{t("ledger.print")}</button></div>
        </>
      )}
    </Modal>
  );
}
