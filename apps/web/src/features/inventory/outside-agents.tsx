"use client";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { CompanyAgentsView, InventoryAgentView } from "@places/contracts";
import { useUnitOptions } from "./use-units";
import { Empty, Field, Icon, Modal, Note, onFormSubmit, useAction, useConfirm } from "@/components/ui";
import { api } from "@/lib/api";

const KEY = ["inventory-agents"];

/**
 * Client 14/12 · Manar's list of outside agents for the unit's «Agent»: add one (name, optional mobile), rename it —
 * every unit that names it reads the new name — or remove it (the units keep it). The API lets only her save.
 */
export function OutsideAgents({ onClose }: { onClose: () => void }) {
  const t = useTranslations("inventory.outsideAgents");
  const run = useAction();
  const ask = useConfirm();
  const qc = useQueryClient();
  const list = useQuery({ queryKey: KEY, queryFn: () => api.get<InventoryAgentView[]>("/inventory/agents") });
  // the unit form's lists and the sheet's names follow at once
  const after = (rows: InventoryAgentView[]) => {
    qc.setQueryData(KEY, rows);
    return Promise.all([qc.invalidateQueries({ queryKey: ["units-options"] }), qc.invalidateQueries({ queryKey: ["not-active", "unit-options"] }),
      qc.invalidateQueries({ queryKey: ["units"] }), qc.invalidateQueries({ queryKey: ["unit"] })]);
  };
  const body = (f: FormData) => ({ name: String(f.get("name") ?? ""), phone: String(f.get("phone") ?? "") });
  // a new key empties the add form once the agent is in
  const [fresh, setFresh] = useState(0);
  const add = onFormSubmit((f) => run(async () => { await after(await api.post<InventoryAgentView[]>("/inventory/agents", body(f))); setFresh((n) => n + 1); }, t("added")));
  const remove = async (a: InventoryAgentView) => {
    if (!(await ask({ verb: "delete", text: t("confirmRemove", { name: a.name }) }))) return;
    void run(async () => after(await api.del<InventoryAgentView[]>(`/inventory/agents/${a.id}`)), t("removed"));
  };
  return (
    <Modal title={t("title")} onClose={onClose}>
      <Note>{t("note")}</Note>
      <form key={fresh} className="grid" onSubmit={add}>
        <Field label={t("name")} req><input name="name" required minLength={2} maxLength={80} /></Field>
        <Field label={t("phone")}><input name="phone" type="tel" dir="ltr" maxLength={20} /></Field>
        <div className="row end wide"><button className="btn"><Icon name="plus" />{t("add")}</button></div>
      </form>
      {list.data?.length ? (
        <div className="agents-list">
          {list.data.map((a) => <AgentRow key={a.id} a={a} onSaved={after} onRemove={() => void remove(a)} />)}
        </div>
      ) : list.isLoading ? null : <Empty text={t("empty")} />}
      <CompanyAgents outside={list.data ?? []} />
    </Modal>
  );
}

function AgentRow({ a, onSaved, onRemove }: { a: InventoryAgentView; onSaved: (rows: InventoryAgentView[]) => Promise<unknown>; onRemove: () => void }) {
  const t = useTranslations("inventory.outsideAgents");
  const run = useAction();
  const [name, setName] = useState(a.name), [phone, setPhone] = useState(a.phone ?? "");
  const changed = name.trim() !== a.name || phone.trim() !== (a.phone ?? "");
  const save = () => void run(async () => onSaved(await api.put<InventoryAgentView[]>(`/inventory/agents/${a.id}`, { name, phone })), t("saved"));
  return (
    <div className="agent-row">
      <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} aria-label={t("name")} />
      <input value={phone} onChange={(e) => setPhone(e.target.value)} type="tel" dir="ltr" maxLength={20} aria-label={t("phone")} placeholder={t("phone")} />
      <small className="hint">{t("units", { count: a.units })}</small>
      <button type="button" className="btn sm" disabled={!changed || name.trim().length < 2} onClick={save}>{t("save")}</button>
      <button type="button" className="btn ghost sm" onClick={onRemove}><Icon name="x" />{t("remove")}</button>
    </div>
  );
}

/**
 * Client 14/12 (Nancy): the agents that count as «Company» — a deal on a unit they brought has «Company» as its Seller,
 * and the whole commission goes to the Buyer side. Manar ticks employees (Randa, Manar, Marwa…) and outside agents.
 */
function CompanyAgents({ outside }: { outside: InventoryAgentView[] }) {
  const t = useTranslations("inventory.outsideAgents.company");
  const run = useAction();
  const qc = useQueryClient();
  const people = useUnitOptions().data?.agents ?? [];
  const saved = useQuery({ queryKey: ["inventory-agents", "company"], queryFn: () => api.get<CompanyAgentsView>("/inventory/agents/company") });
  const [picked, setPicked] = useState<{ employeeIds: string[]; outsideAgentIds: string[] } | null>(null);
  const now = picked ?? saved.data ?? { employeeIds: [], outsideAgentIds: [] };
  const toggle = (k: "employeeIds" | "outsideAgentIds", id: string) =>
    setPicked({ ...now, [k]: now[k].includes(id) ? now[k].filter((x) => x !== id) : [...now[k], id] });
  const save = () => void run(async () => {
    qc.setQueryData(["inventory-agents", "company"], await api.put<CompanyAgentsView>("/inventory/agents/company", now));
    setPicked(null);
  }, t("saved"));
  const box = (k: "employeeIds" | "outsideAgentIds", a: { id: string; name: string }) => (
    <label key={a.id} className="row" style={{ gap: 6 }}><input type="checkbox" checked={now[k].includes(a.id)} onChange={() => toggle(k, a.id)} />{a.name}</label>
  );
  return (
    <section className="card flat" style={{ marginTop: 14 }}>
      <b>{t("title")}</b>
      <p className="hint">{t("note")}</p>
      <p className="hint">{t("people")}</p>
      <div className="row" style={{ flexWrap: "wrap", gap: 12 }}>{people.map((a) => box("employeeIds", a))}</div>
      {outside.length > 0 && <>
        <p className="hint">{t("outside")}</p>
        <div className="row" style={{ flexWrap: "wrap", gap: 12 }}>{outside.map((a) => box("outsideAgentIds", a))}</div>
      </>}
      <div className="row end"><button type="button" className="btn sm" disabled={!picked} onClick={save}>{t("save")}</button></div>
    </section>
  );
}
