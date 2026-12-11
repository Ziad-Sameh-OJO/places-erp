"use client";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { PdfRowsView, UnitDetail, UnitPdfPreview } from "@places/contracts";
import { PDF_ROWS, UNIT_SHEET } from "@places/domain";
import { Chip, Icon, Note, useAction } from "@/components/ui";
import { api } from "@/lib/api";

/**
 * 2.8 · 2.23 · the demo's «PDF & slide» tab: the PDF and the slide in the client's design, each also as PowerPoint (made
 * by the system from the sheet and the Pic & Info photos, nobody edits them), and Manar's «Confirm وانشره للسيلز» (Q15).
 * Any edit sends it back (Q19).
 */
export function UnitPdfTab({ u, canConfirm }: { u: UnitDetail; canConfirm: boolean }) {
  const t = useTranslations("inventory.pdf");
  const qc = useQueryClient();
  const base = `/api/v1/inventory/units/${u.id}`;
  const run = useAction();
  const confirm = () => void run(async () => {
    // Q19: what this screen shows, nothing newer; refused when the unit changed meanwhile, so it's loaded again either way
    try { await api.post(`/inventory/units/${u.id}/pdf/confirm`, { seen: u.updatedAt }); }
    finally { await Promise.all([qc.invalidateQueries({ queryKey: ["unit"] }), qc.invalidateQueries({ queryKey: ["units"] })]); }
  }, t("published"));
  // client 11/12: the Location goes with the file only when ticked, as in the List of options (not every client gets it)
  const [location, setLocation] = useState(true);
  const q = location ? "" : "?location=0";
  return (
    <>
      <DeckPreview u={u} />
      <label className="tog"><input type="checkbox" checked={location} onChange={(e) => setLocation(e.target.checked)} /><span>{t("location")}</span></label>
      <div className="row">
        <a className="btn" href={`${base}/pdf${q}`} target="_blank" rel="noopener noreferrer"><Icon name="file" />{t("openPdf")}</a>
        <a className="btn ghost" href={`${base}/pdf/pptx${q}`}><Icon name="download" />{t("pdfPptx")}</a>
        <a className="btn ghost" href={`${base}/slide${q}`} target="_blank" rel="noopener noreferrer"><Icon name="board" />{t("openSlide")}</a>
        <a className="btn ghost" href={`${base}/slide/pptx${q}`}><Icon name="download" />{t("slidePptx")}</a>
      </div>
      {canConfirm && <PdfRows u={u} />}
      <Note>{t("note")}</Note>
      {u.pdfStatus === "draft" && canConfirm
        ? <button className="btn" onClick={confirm}><Icon name="check" />{t("confirm")}</button>
        : u.pdfStatus === "draft" ? <Chip tone="warn">{t("waiting")}</Chip> : <Chip tone="ok">{t("published2")}</Chip>}
    </>
  );
}

/**
 * client 11/12 · Manar takes spec rows out: of this unit's file (ticked = it shows), or of every unit's file (the second
 * list). A row out of every file shows here unticked and locked. Each change saves at once; the preview follows.
 */
function PdfRows({ u }: { u: UnitDetail }) {
  const t = useTranslations("inventory.pdf");
  const qc = useQueryClient();
  const run = useAction();
  const all = useQuery({ queryKey: ["pdf-rows"], queryFn: () => api.get<PdfRowsView>("/inventory/pdf-rows") });
  const off = new Set(all.data?.hidden ?? []);
  const sheet = UNIT_SHEET[u.type];
  const rows = [...sheet.space, ...sheet.payment].filter(([k]) => k !== "project");
  const save = (path: string, hidden: string[]) => void run(async () => {
    await api.put(path, { hidden });
    await Promise.all([qc.invalidateQueries({ queryKey: ["pdf-rows"] }), qc.invalidateQueries({ queryKey: ["unit"] })]);
  }, t("rowsSaved"));
  const flip = (list: readonly string[], k: string, show: boolean) => (show ? list.filter((x) => x !== k) : [...list, k]);
  return (
    <details className="pdf-rows">
      <summary>{t("rows")}</summary>
      <p className="hint">{t("rowsHint")}</p>
      <div className="pdf-rows-list">
        {rows.map(([k, label]) => (
          <label className="tog" key={k}>
            <input type="checkbox" disabled={off.has(k)} checked={!off.has(k) && !u.pdfHidden.includes(k)} onChange={(e) => save(`/inventory/units/${u.id}/pdf/rows`, flip(u.pdfHidden, k, e.target.checked))} />
            <span>{label}{off.has(k) ? ` · ${t("hiddenAll")}` : ""}</span>
          </label>
        ))}
      </div>
      <h4>{t("rowsAll")}</h4>
      <p className="hint">{t("rowsAllHint")}</p>
      <div className="pdf-rows-list">
        {PDF_ROWS.map(({ key, labels }) => (
          <label className="tog" key={key}>
            <input type="checkbox" disabled={!all.data} checked={!off.has(key)} onChange={(e) => save("/inventory/pdf-rows", flip([...off], key, e.target.checked))} />
            <span>{labels.join(" · ")}</span>
          </label>
        ))}
      </div>
    </details>
  );
}

/**
 * 2.25 · the demo's deckPreview: the PDF's cover and specs page, small, side by side. The API draws them from the unit
 * as it is now, so the key follows its last edit (and any ["unit"] refresh, like the photos', fetches them again).
 */
function DeckPreview({ u }: { u: UnitDetail }) {
  const t = useTranslations("inventory.pdf");
  const q = useQuery({ queryKey: ["unit", u.id, "preview", u.updatedAt, u.photoCount], queryFn: () => api.get<UnitPdfPreview>(`/inventory/units/${u.id}/pdf/preview`) });
  return (
    <div className="b-mini" aria-label={t("preview")}>
      {q.data?.pages.map((html, i) => <MiniPage key={i} html={html} />)}
    </div>
  );
}

/** One 1280 × 720 page scaled to the tile's width; sandboxed (no scripts, nothing reaches the app). */
function MiniPage({ html }: { html: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setScale(el.clientWidth / 1280));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div className="b-mini-pg" ref={box}>
      <iframe srcDoc={html} sandbox="" tabIndex={-1} aria-hidden="true" title="" style={{ transform: `scale(${scale})` }} />
    </div>
  );
}
