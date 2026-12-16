"use client";
import { CloseCompanies } from "./company-names";
import { useDeferredValue, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { CompanyUpdate, type AddedCompany, type CompanyRow, type CompanySheet, type PendingCompany } from "@places/contracts";
import { CONTRACT_ENDING_DAYS, OUTBOUND_WEEKLY_TARGET, keepsCompaniesSheet } from "@places/domain";
import { api } from "@/lib/api";
import { day } from "@/lib/format";
import { serverText } from "@/lib/server-text";
import { useMe } from "@/lib/me";
import { DateInput, Card, ExportButton, Field, Icon, Modal, Note, Table, onFormSubmit, useAction, useToast, MoneyInput } from "@/components/ui";
import { OldDataImport } from "../imports/old-data-import";

const KEY = ["companies"];
const PAGE = 100;

export const usePendingCompanies = (enabled: boolean) =>
  useQuery({ queryKey: [...KEY, "pending"], queryFn: () => api.get<PendingCompany[]>("/companies/pending"), enabled });

/** The demo's columns (the client's archive), in its order. */
const COLS: [keyof CompanyRow, string][] = [
  ["feedback", "feedback"], ["name", "company name"], ["number", "number"], ["contactName", "name"], ["contactTitle", "title"], ["email", "email"],
  ["currentLocation", "current location"], ["currentSpace", "current space"], ["contractStart", "start contract date"], ["contractEnd", "end contract date"],
  ["averageRent", "average current price rent"], ["annualEscalation", "annual escalation"], ["date", "date"],
];
const cell = (c: CompanyRow, k: keyof CompanyRow) => {
  const v = c[k];
  if (v === null || v === "") return "—";
  if (k === "contractStart" || k === "contractEnd" || k === "date") return day(String(v));
  if (k === "annualEscalation") return `${Number(v)}%`;
  return String(v);
};

/** Demo «شيت الشركات» (1.20): new companies from leads to add, the Outbound row, the category filter, the sheet. */
export function CompaniesSheet() {
  const t = useTranslations("leads.companies");
  const { me, part } = useMe();
  // client 16/12 (Nancy): the page, «إضافة شركة وتعديلها», «رفع شيت شركات» and «تصدير» are parts of their own (the API checks the same)
  const opened = part("leads", "companiesSheet");
  const keeper = keepsCompaniesSheet(me?.roles ?? []); // comfort only: the API decides
  const adds = keeper && part("leads", "companiesAdd");
  const telesales = !!me?.roles.includes("telesales"); // her Outbound count (15 a week)
  const [category, setCategory] = useState("");
  const [soon, setSoon] = useState(false); // 1.21 «عقدهم بيخلص خلال 90 يوم»
  const [editing, setEditing] = useState<CompanyRow | "new" | null>(null); // «+ شركة جديدة» or a company opened from the sheet
  // «بحث» by name (any spelling, #588) or number: only the first 100 rows show, so the rest are reached by searching
  const [q, setQ] = useState("");
  const query = useDeferredValue(q.trim());
  const filters = new URLSearchParams({ ...(category ? { category } : {}), ...(soon ? { endingWithin: String(CONTRACT_ENDING_DAYS) } : {}), ...(query ? { q: query } : {}) });
  const sheet = useQuery({
    queryKey: [...KEY, filters.toString()], placeholderData: keepPreviousData, enabled: opened,
    queryFn: () => api.get<CompanySheet>(`/companies?pageSize=${PAGE}&${filters}`),
  });
  const s = sheet.data;
  if (!opened) return me ? <Note>{t("closed")}</Note> : null;
  return (
    <>
      {adds && <PendingList categories={s?.categories.map((c) => c.name) ?? []} />}
      <div className="toolbar">
        <label className="search"><Icon name="search" /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} maxLength={120} placeholder={t("search")} aria-label={t("search")} /></label>
        <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label={t("category")}>
          <option value="">{t("allCategories", { count: s?.categories.length ?? 0 })}</option>
          {(s?.categories ?? []).map((c) => <option key={c.name} value={c.name}>{serverText(c.name)} · {c.count}</option>)}
        </select>
        <label className="tog"><input type="checkbox" checked={soon} onChange={(e) => setSoon(e.target.checked)} /><span>{t("endingSoon", { days: CONTRACT_ENDING_DAYS })}</span></label>
        <span className="hint spacer">{t("count", { count: s?.total ?? 0 })}{telesales && s && <> · {t.rich("outbound", { count: s.outboundThisWeek, target: OUTBOUND_WEEKLY_TARGET, b: (c) => <b>{c}</b> })}</>}</span>
        {adds && <button className="btn sm" onClick={() => setEditing("new")}><Icon name="plus" />{t("newButton")}</button>}
        {keeper && part("leads", "companiesImport") && <OldDataImport kind="companies" label={t("import")} />}
        {part("leads", "companiesExport") && <ExportButton module="leads" path="/companies/export" query={filters} filename={soon ? t("fileEnding") : t("file")} label={t("export")} />}
      </div>
      <Table className="wide sheet-lines pin-name" head={[...COLS.map(([, h]) => h), ...(category ? [] : ["category"])]}
        rows={(s?.items ?? []).map((c) => [...COLS.map(([k]) => k === "contractEnd" && soon ? <span key={k} className="bad-t">{cell(c, k)}</span> : cell(c, k)), ...(category ? [] : [serverText(c.category)])])} empty={t("empty")}
        {...(adds ? { onRow: (i: number) => setEditing(s?.items[i] ?? null) } : {})} />
      {adds && (s?.items.length ?? 0) > 0 && <p className="hint">{t("editHint")}</p>}
      {editing && s && <CompanyForm company={editing === "new" ? null : editing} categories={s.categories.map((c) => c.name)} onClose={() => setEditing(null)} />}
      {s && s.total > s.items.length && <p className="hint">{t("shownFirst", { shown: s.items.length, total: s.total })}</p>}
    </>
  );
}

/** «شركات جديدة محتاجة تتضاف»: each one with its category and «أضف للشيت». */
function PendingList({ categories }: { categories: string[] }) {
  const t = useTranslations("leads.companies");
  const run = useAction();
  const toast = useToast();
  const qc = useQueryClient();
  const pending = usePendingCompanies(true).data ?? [];
  if (!pending.length) return null;
  const add = (p: PendingCompany) => onFormSubmit((f) => run(async () => {
    const c = await api.post<AddedCompany>(`/companies/pending/${p.id}`, { category: String(f.get("category") ?? "") });
    toast(t("added", { name: c.name, category: serverText(c.category) }));
    await qc.invalidateQueries({ queryKey: KEY });
  }));
  return (
    <Card className="flat attn" title={t("pendingTitle")} icon="alert">
      {pending.map((p) => (
        <form className="line-item" key={p.id} onSubmit={add(p)}>
          <span><span><b>{p.name}</b> · {t("pendingLine", { code: p.lead.code, by: p.by })}</span></span>
          <select name="category" required defaultValue={p.category && categories.includes(p.category) ? p.category : ""} aria-label={t("categoryOf", { name: p.name })} style={{ maxWidth: 170 }}><option value="" disabled>{t("pickCategory")}</option>{categories.map((c) => <option key={c} value={c}>{serverText(c)}</option>)}</select>
          <button className="btn sm">{t("addToSheet")}</button>
        </form>
      ))}
    </Card>
  );
}

/**
 * A company's card: clicking it in the sheet opens every column, in the sheet's order, to change (an empty box clears
 * it); «+ شركة جديدة» opens the same form empty (Nancy 16/12). The sheet's keepers only (M-01 2.1).
 */
const NO_COMPANY: CompanyRow = { id: "", name: "", category: "", number: null, contactName: null, contactTitle: null, email: null, currentLocation: null, currentSpace: null,
  contractStart: null, contractEnd: null, averageRent: null, annualEscalation: null, feedback: null, outbound: false, date: "" };
function CompanyForm({ company, categories, onClose }: { company: CompanyRow | null; categories: string[]; onClose: () => void }) {
  const t = useTranslations("leads.companies");
  const run = useAction();
  const toast = useToast();
  const qc = useQueryClient();
  const c = company ?? NO_COMPANY;
  const [name, setName] = useState(c.name); // a new one: «فيه شركة اسمها قريب» while typing (client, 22 Nov)
  const save = (f: FormData) => run(async () => {
    const text = (k: string) => { const v = String(f.get(k) ?? "").trim(); return v || null; };
    const number = (k: string) => { const v = text(k); return v === null ? null : Number(v); };
    const check = CompanyUpdate.safeParse({
      name: text("name") ?? "", category: text("category") ?? "", number: text("number") ?? "", contactName: text("contactName"), contactTitle: text("contactTitle"),
      email: text("email"), currentLocation: text("currentLocation"), currentSpace: number("currentSpace"), contractStart: text("contractStart"), contractEnd: text("contractEnd"),
      averageRent: text("averageRent"), annualEscalation: number("annualEscalation"), feedback: text("feedback"), contactedOn: text("contactedOn"),
    });
    // the field's own words («الإيميل غلط»), not the whole ZodError as JSON
    if (!check.success) throw new Error(check.error.issues[0]!.message);
    if (company) {
      await api.patch(`/companies/${c.id}`, check.data);
      toast(t("saved", { name: check.data.name }));
    } else {
      const added = await api.post<AddedCompany>("/companies", check.data);
      toast(added.leadCode ? t("addedInLead", { code: added.leadCode }) : t("addedNew", { name: added.name }));
    }
    await qc.invalidateQueries({ queryKey: KEY });
    onClose();
  });
  const v = (x: string | number | null) => (x === null ? "" : String(x));
  return (
    <Modal title={company ? t("editTitle", { name: c.name }) : t("newTitle")} onClose={onClose}>
      <form className="grid" onSubmit={onFormSubmit(save)}>
        <Field label="company name" req><input name="name" required maxLength={160} value={name} onChange={(e) => setName(e.target.value)} autoFocus={!company} /></Field>
        <Field label={t("category")} req>
          <select name="category" required defaultValue={c.category}>
            {!company && <option value="" disabled>{t("pickCategory")}</option>}
            {(!c.category || categories.includes(c.category) ? categories : [c.category, ...categories]).map((x) => <option key={x} value={x}>{serverText(x)}</option>)}
          </select>
        </Field>
        {!company && <div className="wide"><CloseCompanies name={name} onPick={setName} /></div>}
        <Field label="feedback" wide><textarea name="feedback" defaultValue={v(c.feedback)} maxLength={2000} /></Field>
        <Field label="number" req><input name="number" required maxLength={40} defaultValue={v(c.number)} /></Field>
        <Field label="name"><input name="contactName" maxLength={120} defaultValue={v(c.contactName)} /></Field>
        <Field label="title"><input name="contactTitle" maxLength={120} defaultValue={v(c.contactTitle)} /></Field>
        <Field label="email"><input name="email" type="email" maxLength={200} defaultValue={v(c.email)} /></Field>
        <Field label="current location"><input name="currentLocation" maxLength={200} defaultValue={v(c.currentLocation)} /></Field>
        <Field label="current space"><input name="currentSpace" type="number" min={1} step={1} defaultValue={v(c.currentSpace)} /></Field>
        <Field label="start contract date"><DateInput name="contractStart" defaultValue={v(c.contractStart)} /></Field>
        <Field label="end contract date"><DateInput name="contractEnd" defaultValue={v(c.contractEnd)} /></Field>
        <Field label="average current price rent"><MoneyInput name="averageRent" defaultValue={c.averageRent ? String(Number(c.averageRent)) : ""} /></Field>
        <Field label={t("date")}><DateInput name="contactedOn" defaultValue={c.date || undefined} /></Field>
        <Field label="annual escalation (%)"><input name="annualEscalation" type="number" min={0} max={100} step="0.01" defaultValue={c.annualEscalation ? String(Number(c.annualEscalation)) : ""} /></Field>
        <div className="row end wide">
          <button type="button" className="btn ghost" onClick={onClose}>{t("cancel")}</button>
          <button className="btn"><Icon name={company ? "check" : "plus"} />{company ? t("save") : t("add")}</button>
        </div>
      </form>
    </Modal>
  );
}
