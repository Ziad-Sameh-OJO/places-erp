"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Settings } from "@places/contracts";
import type { Channel } from "@places/domain";
import { api } from "@/lib/api";
import { useMe } from "@/lib/me";
import { Card, Field, Icon, Note, onFormSubmit, Table, Tick, useAction, useToast } from "@/components/ui";
import { MailLog } from "./mail-log";
import { MailServerCard } from "./mail-server";
import { useTranslations } from "next-intl";
import { serverText } from "@/lib/server-text";
import { useCanSet } from "@/features/settings/can-set";

interface Rule { key: string; label: string; to: string; channels: Channel[]; important: boolean }
const CH: Channel[] = ["app", "push", "email"];

/** M-14: each event goes to whom and on which channel; the sending address. */
export function NotificationRules() {
  const t = useTranslations("notifications.rules");
  const chLabel = (c: Channel) => t(`channels.${c}`);
  const qc = useQueryClient();
  const run = useAction(), toast = useToast();
  const { can, part } = useMe();
  const canSet = useCanSet(); // the From is a setting: «master: edit»'s share goes through «تعديل الإعدادات» (client 16/12)
  const ed = can("integrations", "edit");
  // client 16/12 (Nancy): each section and button of the page is a part of its own (the API checks the same parts)
  const sender = part("integrations", "secSender"), table = part("integrations", "secRules"), server = ed && part("integrations", "secServer");
  const editRules = ed && part("integrations", "btnRules"), log = ed && part("integrations", "secLog");
  const rules = useQuery({ queryKey: ["notif-rules"], queryFn: () => api.get<Rule[]>("/notifications/rules"), enabled: table });
  const s = useQuery({ queryKey: ["settings"], queryFn: () => api.get<Settings>("/settings") });
  // each save sends the whole row: the ticks wait for it, so a quick second tick isn't sent from a stale row (L18e)
  const toggle = (r: Rule, c: Channel, on: boolean) => run(async () => {
    await api.put(`/notifications/rules/${r.key}`, { channels: on ? [...r.channels, c] : r.channels.filter((x) => x !== c) });
    await qc.invalidateQueries({ queryKey: ["notif-rules"] });
  }, t("saved"));
  const testMail = () => run(async () => {
    const r = await api.post<{ to: string; from: string }>("/notifications/mail/test");
    await qc.invalidateQueries({ queryKey: ["mail-log"] });
    toast(t("from.testSent", { from: r.from, to: r.to }));
  });
  return (
    <>
      <div className="cols">
        {/* whoever sets the rules sees the whole server (M-14 3.1); the others (or with the server's part closed) the From and the test */}
        {server ? <MailServerCard /> : sender && <Card title={t("from.title")} icon="send" sub={t("from.sub")}>
          {s.data && <form className="form" onSubmit={onFormSubmit((f) => run(async () => { await api.put("/settings/notificationsFrom", { value: f.get("from") }); await qc.invalidateQueries({ queryKey: ["settings"] }); }, t("saved")))}>
            <Field label={t("from.label")}><input name="from" type="email" dir="ltr" defaultValue={s.data.notificationsFrom} disabled={!canSet("notificationsFrom")} /></Field>
            <div className="row end">
              {/* 12.14 · demo admin.js nfTest: to my own address; the result shows in «سجل الإيميلات» */}
              <button type="button" className="btn ghost sm" onClick={() => void testMail()}><Icon name="send" />{t("from.test")}</button>
              {canSet("notificationsFrom") && <button className="btn ghost sm">{t("save")}</button>}
            </div>
          </form>}
        </Card>}
        <Card title={t("prefs.title")} icon="bell" sub={t("prefs.sub")}>
          <Note>{t("prefs.note")}</Note>
        </Card>
      </div>
      {table && <Card title={t("title")} icon="bell" sub={t("sub")}>
        <Table head={[t("head.event"), t("head.to"), ...CH.map(chLabel)]} rows={(rules.data ?? []).map((r) => [
          <b key="l">{serverText(r.label)}{r.important && t("important")}</b>, serverText(r.to),
          ...CH.map((c) => <Tick key={c} checked={r.channels.includes(c)} disabled={!editRules || run.busy} label={`${serverText(r.label)} ${chLabel(c)}`} onChange={(v) => toggle(r, c, v)} />),
        ])} />
        <Note>{t("pushNote")}</Note>
      </Card>}
      {log && <MailLog />}
    </>
  );
}
