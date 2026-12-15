"use client";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { RentedTabView } from "@places/contracts";
import { Field, Icon, Modal, Note, Table, onFormSubmit, useAction, useConfirm } from "@/components/ui";
import { MultiPick } from "@/features/leads/multi-pick";
import { api } from "@/lib/api";
import { num } from "@/lib/format";
import { serverText } from "@/lib/server-text";

/**
 * client 14/12: the «Rented» sheet split at the bottom like the client's Excel — «كل الـ Rented», Rented New Cairo,
 * Rented Zayed, Rented Clinic… each with its count, and «+» for Manar to add, rename or remove a tab.
 */
export function RentedTabsBar({ tabs, value, onChange, editable, areas }: {
  tabs: RentedTabView[]; value: string | undefined; onChange: (id: string | undefined) => void; editable: boolean; areas: string[];
}) {
  const t = useTranslations("inventory.rentedTabs");
  const [editing, setEditing] = useState(false);
  return (
    <>
      <div className="sheet-tabs" role="tablist" aria-label={t("title")}>
        <button role="tab" aria-selected={!value} onClick={() => onChange(undefined)}>{t("all")}</button>
        {tabs.map((x) => (
          <button key={x.id} role="tab" aria-selected={value === x.id} onClick={() => onChange(x.id)}><bdi>{x.name}</bdi> <span className="tab-n">{num(x.count)}</span></button>
        ))}
        {editable && <button onClick={() => setEditing(true)} title={t("edit")} aria-label={t("edit")}><Icon name="plus" /></button>}
      </div>
      {editing && <RentedTabsEditor tabs={tabs} areas={areas} onClose={() => setEditing(false)} onRemoved={(id) => value === id && onChange(undefined)} />}
    </>
  );
}

function RentedTabsEditor({ tabs, areas, onClose, onRemoved }: { tabs: RentedTabView[]; areas: string[]; onClose: () => void; onRemoved: (id: string) => void }) {
  const t = useTranslations("inventory.rentedTabs");
  const tc = useTranslations("inventory.common");
  const qc = useQueryClient();
  const run = useAction();
  const ask = useConfirm();
  const [edit, setEdit] = useState<RentedTabView | null>(null);
  const [picked, setPicked] = useState("");
  const start = (x: RentedTabView | null) => { setEdit(x); setPicked(x ? x.areas.join(",") : ""); };
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ["rented-tabs"] }), qc.invalidateQueries({ queryKey: ["units"] })]);
  // the areas on the settings list, plus any a tab still has that was taken off the list since
  const options = [...new Set([...areas, ...(edit?.areas ?? [])])].map((a) => ({ id: a, name: serverText(a) }));
  const save = (d: FormData) => {
    const body = { name: String(d.get("name") ?? "").trim(), areas: picked ? picked.split(",") : [] };
    void run(async () => {
      if (edit) await api.put(`/inventory/rented-tabs/${edit.id}`, body); else await api.post("/inventory/rented-tabs", body);
      await refresh();
      start(null);
    }, edit ? t("edited") : t("added"));
  };
  const remove = async (x: RentedTabView) => (await ask({ verb: "delete", what: x.name })) && void run(async () => {
    await api.del(`/inventory/rented-tabs/${x.id}`);
    onRemoved(x.id);
    if (edit?.id === x.id) start(null);
    await refresh();
  }, t("removed"));
  return (
    <Modal title={t("title")} onClose={onClose}>
      <Note>{t("note")}</Note>
      <Table head={[t("tab"), t("areas"), ""]} empty={t("empty")} rows={tabs.map((x) => [
        <b key="n">{x.name}</b>, <span key="a" className="hint">{x.areas.length ? x.areas.map(serverText).join(" · ") : t("byHand")}</span>,
        <span key="b" className="row">
          <button type="button" className="btn ghost sm" onClick={() => start(x)}>{t("editOne")}</button>
          <button type="button" className="btn ghost sm" onClick={() => remove(x)}><Icon name="x" />{t("remove")}</button>
        </span>,
      ])} />
      <form key={edit?.id ?? "new"} className="grid" onSubmit={onFormSubmit(save)}>
        <Field label={t("name")} req><input name="name" required minLength={2} maxLength={60} defaultValue={edit?.name ?? "Rented "} /></Field>
        <Field label={t("areas")}><MultiPick label={t("areas")} all={t("pickAreas")} picked={picked} options={options} onChange={setPicked} /></Field>
        <div className="row end wide">
          {edit && <button type="button" className="btn ghost" onClick={() => start(null)}>{tc("cancel")}</button>}
          <button className="btn">{edit ? t("save") : <><Icon name="plus" />{t("add")}</>}</button>
        </div>
      </form>
    </Modal>
  );
}
