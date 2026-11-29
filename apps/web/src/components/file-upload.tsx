"use client";
import { useEffect, useState } from "react";
import { FILE_KINDS, UploadRequest, uploadMime, type FileKind, type StoredFile, type UploadTicket } from "@places/contracts";
import { createTranslator, useTranslations } from "next-intl";
import { api } from "@/lib/api";
import { messages } from "@/i18n/messages";
import { currentLocale } from "@/lib/locale";
import { serverText } from "@/lib/server-text";
import { Icon, useToast } from "@/components/ui";

/** `put` is a plain function (no hooks): its error texts come from the messages in the page's language. */
const tUpload = () => createTranslator({ locale: currentLocale(), messages: messages[currentLocale()], namespace: "ui.upload" });

/** PUT straight to storage with progress (fetch has no upload progress, XHR does). */
export function put(t: UploadTicket, file: Blob, onProgress: (pct: number) => void) {
  return new Promise<void>((ok, fail) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", t.url);
    for (const [k, v] of Object.entries(t.headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => (xhr.status < 300 ? ok() : fail(new Error(tUpload()("failedRetry"))));
    xhr.onerror = () => fail(new Error(tUpload()("noStorage")));
    xhr.send(file);
  });
}

/**
 * Pick → preview → progress bar → done. The file goes straight to storage with a short link from the API, which checks
 * the type and size before (here and on the server) and after the upload.
 */
/** `sheets`: «Seats» (client 29/11) takes PDF, Word or an image in one picker (purpose "sheets"); `kind` is then the icon. */
export function FileUpload({ kind, label, onUploaded, sheets }: { kind: FileKind; label?: string; onUploaded?: (f: StoredFile) => void; sheets?: boolean }) {
  const kinds: FileKind[] = sheets ? ["pdf", "word", "image"] : [kind];
  const toast = useToast();
  const t = useTranslations("ui.upload");
  const [preview, setPreview] = useState<string | null>(null);
  const [pct, setPct] = useState<number | null>(null);
  const [done, setDone] = useState<StoredFile | null>(null);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    // a Word file is only ever a document template («المستندات»)
    const mime = uploadMime(file.name, file.type); // a .docx some phones give no type
    const req = { name: file.name, mime, size: file.size, ...(sheets ? { purpose: "sheets" as const } : kind === "word" ? { purpose: "template" as const } : {}) };
    const check = UploadRequest.safeParse(req);
    if (!check.success || !kinds.some((k) => (FILE_KINDS[k].mimes as readonly string[]).includes(mime))) {
      return toast(check.success ? t(sheets ? "needSheet" : kind === "image" ? "needImage" : kind === "word" ? "needWord" : "needPdf") : check.error.issues[0]!.message, "bad");
    }
    setDone(null);
    setPreview(kind === "image" && !sheets ? URL.createObjectURL(file) : null);
    setPct(0);
    try {
      const t = await api.post<UploadTicket>("/files/uploads", req);
      await put(t, file, setPct);
      const f = await api.post<StoredFile>(`/files/${t.id}/complete`);
      setDone(f);
      onUploaded?.(f);
    } catch (e) {
      toast(e instanceof Error ? e.message : t("failed"), "bad");
    } finally {
      setPct(null);
    }
  };

  return (
    <div className="upload">
      <label className="btn ghost">
        <Icon name={kind === "image" ? "camera" : "file"} />{label ?? (kind === "image" ? t("image") : kind === "word" ? t("word") : t("pdf"))}
        <input type="file" hidden accept={[...kinds.flatMap((k) => FILE_KINDS[k].mimes), ...(kinds.includes("word") ? [".docx"] : [])].join(",")} disabled={pct !== null} onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
      </label>
      <span className="hint">{t("max", { max: serverText(FILE_KINDS[kind].max) })}</span>
      {preview && <img src={preview} alt="" style={{ display: "block", maxWidth: 220, maxHeight: 160, borderRadius: 10, marginTop: 10, objectFit: "cover" }} />}
      {pct !== null && <div className="bar" role="progressbar" aria-valuenow={pct} aria-label={t("progress")} style={{ marginTop: 10 }}><i style={{ width: `${pct}%` }} /></div>}
      {done && <p className="hint"><Icon name="check" /> {t("done", { name: done.name })}</p>}
    </div>
  );
}
