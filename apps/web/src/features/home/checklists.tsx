"use client";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { ChecklistItemInput, ChecklistItemView, ChecklistView } from "@places/contracts";
import { CHECKLIST_REPEATS } from "@places/domain";
import { Card, Chip, Empty, Field, Icon, Modal, Tick, onFormSubmit, useAction } from "@/components/ui";
import { api } from "@/lib/api";
import { dateLocale, day } from "@/lib/format";

const KEY = ["me", "checklists"];
const BASE = "/me/checklists";

type ListDraft = { id?: string; name: string; repeat: ChecklistView["repeat"] };
type ItemDraft = { listId: string; id?: string } & Partial<ChecklistItemView>;

/**
 * Client 2/12 · «Checklist» under «مهامي النهارده» (not a to-do list): the person's own lists, each a collapsible block
 * with its «3/5 · 60%»; a tick or a count towards a target per item; a repeating list starts clean every period and
 * «اللي فات» shows how the past ones ended. Private: the API only ever answers with the signed-in person's lists.
 */
export function ChecklistsCard() {
  const t = useTranslations("pages.home.checklist");
  const lists = useQuery({ queryKey: KEY, queryFn: () => api.get<ChecklistView[]>(BASE) });
  const [list, setList] = useState<ListDraft | null>(null);
  const [item, setItem] = useState<ItemDraft | null>(null);
  const data = lists.data ?? [];
  return (
    <Card title={t("title")} icon="check" sub={t("sub")} extra={<button className="btn ghost sm" onClick={() => setList({ name: "", repeat: "day" })}><Icon name="plus" />{t("newList")}</button>}>
      {!lists.isLoading && !data.length && <Empty text={t("empty")} icon="check" />}
      <div style={{ display: "grid", gap: 8 }}>
        {data.map((l, i) => <ChecklistBlock key={l.id} l={l} ids={data.map((x) => x.id)} index={i} onEdit={() => setList(l)} onItem={setItem} />)}
      </div>
      {list && <ListForm draft={list} onClose={() => setList(null)} />}
      {item && <ItemForm draft={item} onClose={() => setItem(null)} />}
    </Card>
  );
}

/** Moves one id up (-1) or down (+1) in the order and sends the whole order. */
const moved = (ids: string[], index: number, by: -1 | 1) => {
  const out = [...ids];
  [out[index], out[index + by]] = [out[index + by]!, out[index]!];
  return out;
};

function ChecklistBlock({ l, ids, index, onEdit, onItem }: { l: ChecklistView; ids: string[]; index: number; onEdit: () => void; onItem: (d: ItemDraft) => void }) {
  const t = useTranslations("pages.home.checklist");
  const run = useAction();
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: KEY });
  const remove = () => {
    if (window.confirm(t("deleteListConfirm", { name: l.name }))) void run(async () => { await api.del(`${BASE}/${l.id}`); await refresh(); }, t("deleted"));
  };
  return (
    <details className="hist" open>
      <summary>
        <span className="row" style={{ display: "inline-flex", justifyContent: "space-between", width: "calc(100% - 20px)" }}>
          <span className="row"><b>{l.name}</b><Chip plain>{t(`repeats.${l.repeat}`)}</Chip></span>
          <span className="row" style={{ gap: 6 }}><small className="num">{t("progress", l.progress)}</small><div className="bar" style={{ width: 90 }}><i style={{ width: `${l.progress.percent}%` }} /></div></span>
        </span>
      </summary>
      <div style={{ display: "grid", gap: 6, marginTop: 8 }}>
        {!l.items.length && <small className="hint">{t("noItems")}</small>}
        {l.items.map((it, i) => <ItemRow key={it.id} l={l} it={it} index={i} onEdit={() => onItem({ listId: l.id, ...it })} />)}
        <div className="row" style={{ marginTop: 4 }}>
          <button className="btn ghost sm" onClick={() => onItem({ listId: l.id, kind: "tick" })}><Icon name="plus" />{t("addItem")}</button>
          <button className="btn ghost sm" onClick={onEdit}>{t("edit")}</button>
          {index > 0 && <button className="btn ghost sm" aria-label={t("up")} onClick={() => run(async () => { await api.put(`${BASE}/order`, { ids: moved(ids, index, -1) }); await refresh(); })}>↑</button>}
          {index < ids.length - 1 && <button className="btn ghost sm" aria-label={t("down")} onClick={() => run(async () => { await api.put(`${BASE}/order`, { ids: moved(ids, index, 1) }); await refresh(); })}>↓</button>}
          <button className="btn ghost sm" onClick={remove}><Icon name="x" />{t("deleteList")}</button>
        </div>
        {l.history.length > 0 && (
          <details>
            <summary><small>{t("past")}</small></summary>
            <ul style={{ margin: "6px 0 0", paddingInlineStart: 18 }}>
              {l.history.map((h) => (
                <li key={h.period}><small>
                  <b>{periodLabel(h.period, t)}</b>: {h.counts.map((c) => `${c.count}/${c.target} ${c.text}`).join(" · ")}{h.counts.length ? " · " : ""}{t("pastLine", { done: h.done, total: h.total })}
                </small></li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </details>
  );
}

function ItemRow({ l, it, index, onEdit }: { l: ChecklistView; it: ChecklistItemView; index: number; onEdit: () => void }) {
  const t = useTranslations("pages.home.checklist");
  const run = useAction();
  const qc = useQueryClient();
  const path = `${BASE}/${l.id}/items/${it.id}`;
  const refresh = () => qc.invalidateQueries({ queryKey: KEY });
  const mark = (b: { done?: boolean; count?: number }) => run(async () => { await api.put(`${path}/mark`, b); await refresh(); });
  const order = (by: -1 | 1) => run(async () => { await api.put(`${BASE}/${l.id}/items/order`, { ids: moved(l.items.map((x) => x.id), index, by) }); await refresh(); });
  const remove = () => {
    if (window.confirm(t("deleteItemConfirm", { text: it.text }))) void run(async () => { await api.del(path); await refresh(); });
  };
  const target = it.target ?? 1;
  return (
    <div style={{ display: "grid", gap: 4, padding: "6px 0", borderTop: "1px solid var(--line)" }}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <span className="row" style={{ gap: 6 }}>
          {it.kind === "tick" && <Tick checked={it.done} onChange={(done) => void mark({ done })} label={it.text} />}
          <span style={it.kind === "tick" && it.done ? { textDecoration: "line-through", color: "var(--ink-3)" } : undefined}>{it.text}</span>
          {it.time && <Chip plain><Icon name="clock" />{it.time}</Chip>}
        </span>
        <span className="row" style={{ gap: 2 }}>
          {index > 0 && <button className="icon-btn" aria-label={t("up")} onClick={() => void order(-1)}>↑</button>}
          {index < l.items.length - 1 && <button className="icon-btn" aria-label={t("down")} onClick={() => void order(1)}>↓</button>}
          <button className="btn ghost sm" onClick={onEdit}>{t("edit")}</button>
          <button className="icon-btn" aria-label={t("delete")} onClick={remove}><Icon name="x" /></button>
        </span>
      </div>
      {it.kind === "count" && (
        <div className="row" style={{ gap: 6 }}>
          <button className="btn ghost sm" aria-label={t("less")} disabled={it.count <= 0} onClick={() => void mark({ count: it.count - 1 })}>−</button>
          <input key={it.count} type="number" min={0} inputMode="numeric" aria-label={t("count")} defaultValue={it.count} style={{ width: 80 }}
            onBlur={(e) => { const n = Math.max(0, Math.floor(Number(e.target.value))); if (Number.isFinite(n) && n !== it.count) void mark({ count: n }); }}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
          <button className="btn ghost sm" aria-label={t("more")} onClick={() => void mark({ count: it.count + 1 })}>+</button>
          <small className="num">{it.count} / {target}</small>
          <div className={`bar ${it.count >= target ? "" : "warn"}`} style={{ flex: 1 }}><i style={{ width: `${Math.min(100, (it.count / target) * 100)}%` }} /></div>
        </div>
      )}
    </div>
  );
}

/** "2026-12-02" · "W2026-11-28" · "2026-12" · "2026-Q4" (domain periodKey) as the reader reads it. */
function periodLabel(p: string, t: ReturnType<typeof useTranslations<"pages.home.checklist">>) {
  if (p.startsWith("W")) return t("week", { date: day(p.slice(1)) });
  if (/^\d{4}-\d{2}-\d{2}$/.test(p)) return day(p);
  if (/^\d{4}-\d{2}$/.test(p)) return new Date(`${p}-15T12:00:00Z`).toLocaleDateString(dateLocale(), { timeZone: "UTC", month: "long", year: "numeric" });
  return p;
}

function ListForm({ draft, onClose }: { draft: ListDraft; onClose: () => void }) {
  const t = useTranslations("pages.home.checklist");
  const run = useAction();
  const qc = useQueryClient();
  const save = (f: FormData) => run(async () => {
    const body = { name: String(f.get("name") ?? ""), repeat: String(f.get("repeat")) };
    if (draft.id) await api.patch(`${BASE}/${draft.id}`, body); else await api.post(BASE, body);
    await qc.invalidateQueries({ queryKey: KEY });
    onClose();
  }, t("saved"));
  return (
    <Modal title={draft.id ? t("editList") : t("newList")} onClose={onClose}>
      <form className="grid" onSubmit={onFormSubmit(save)}>
        <Field label={t("name")} req wide><input name="name" defaultValue={draft.name} required maxLength={80} placeholder={t("namePlaceholder")} /></Field>
        <Field label={t("repeat")} req wide>
          <select name="repeat" defaultValue={draft.repeat}>{CHECKLIST_REPEATS.map((r) => <option key={r} value={r}>{t(`repeats.${r}`)}</option>)}</select>
        </Field>
        <div className="row end wide"><button className="btn"><Icon name="check" />{t("save")}</button></div>
      </form>
    </Modal>
  );
}

function ItemForm({ draft, onClose }: { draft: ItemDraft; onClose: () => void }) {
  const t = useTranslations("pages.home.checklist");
  const run = useAction();
  const qc = useQueryClient();
  const [kind, setKind] = useState(draft.kind ?? "tick");
  const save = (f: FormData) => run(async () => {
    const body: ChecklistItemInput = {
      text: String(f.get("text") ?? ""), kind, target: kind === "count" ? Number(f.get("target")) : null, time: String(f.get("time") ?? "") || null,
    };
    if (draft.id) await api.patch(`${BASE}/${draft.listId}/items/${draft.id}`, body); else await api.post(`${BASE}/${draft.listId}/items`, body);
    await qc.invalidateQueries({ queryKey: KEY });
    onClose();
  }, t("saved"));
  return (
    <Modal title={draft.id ? t("editItem") : t("newItem")} onClose={onClose}>
      <form className="grid" onSubmit={onFormSubmit(save)}>
        <Field label={t("text")} req wide><input name="text" defaultValue={draft.text ?? ""} required maxLength={200} placeholder={t("textPlaceholder")} /></Field>
        <Field label={t("kind")} req>
          <select value={kind} onChange={(e) => setKind(e.target.value as "tick" | "count")}>
            <option value="tick">{t("kinds.tick")}</option><option value="count">{t("kinds.count")}</option>
          </select>
        </Field>
        {kind === "count" && <Field label={t("target")} req><input name="target" type="number" min={1} required defaultValue={draft.target ?? ""} inputMode="numeric" /></Field>}
        <Field label={t("time")}><input name="time" type="time" defaultValue={draft.time ?? ""} /></Field>
        <div className="row end wide"><button className="btn"><Icon name="check" />{t("save")}</button></div>
      </form>
    </Modal>
  );
}
