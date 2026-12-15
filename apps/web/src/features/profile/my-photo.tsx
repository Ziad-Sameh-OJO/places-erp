"use client";
import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { UploadRequest, uploadMime, type StoredFile, type UploadTicket } from "@places/contracts";
import { api } from "@/lib/api";
import { Icon, useAction } from "@/components/ui";
import { put } from "@/components/file-upload";

/** The address of someone's photo; `v` (the photo's id) makes a new photo a new address, so the old one may stay cached. */
export const photoUrl = (userId: string, photoId: string | null | undefined) => (photoId ? `/api/v1/auth/photo/${userId}?v=${photoId}` : null);

/**
 * Client 14/12: «حسابي» — add, change or remove my own photo. The image goes to storage like any upload (checked before
 * and after), then becomes my account's photo; the one before it is deleted.
 */
export function MyPhoto({ userId, name, photoId }: { userId: string; name: string; photoId: string | null }) {
  const t = useTranslations("pages.profile");
  const qc = useQueryClient();
  const run = useAction();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const src = photoUrl(userId, photoId);
  const pick = (file: File | undefined) => {
    if (!file) return;
    const req = { name: file.name, mime: uploadMime(file.name, file.type), size: file.size };
    setBusy(true);
    void run(async () => {
      try {
        if (!["image/jpeg", "image/png", "image/webp"].includes(req.mime)) throw new Error(t("photoNeedImage"));
        const ok = UploadRequest.safeParse(req);
        if (!ok.success) throw new Error(ok.error.issues[0]!.message);
        const ticket = await api.post<UploadTicket>("/files/uploads", req);
        await put(ticket, file, () => undefined);
        await api.post<StoredFile>(`/files/${ticket.id}/complete`);
        await api.put("/auth/photo", { fileId: ticket.id });
        await qc.invalidateQueries({ queryKey: ["me"] });
      } finally { setBusy(false); if (input.current) input.current.value = ""; }
    }, t("photoSaved"));
  };
  const remove = () => void run(async () => { await api.del("/auth/photo"); await qc.invalidateQueries({ queryKey: ["me"] }); }, t("photoRemoved"));
  return (
    <div className="row" style={{ alignItems: "center", gap: 14, marginBottom: 12 }}>
      <span className="avatar" style={{ width: 72, height: 72, fontSize: 28, overflow: "hidden" }}>
        {src ? <img src={src} alt={name} style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : name.replace(/^(د\.|م\.|أ\.)\s*/, "").charAt(0)}
      </span>
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => pick(e.target.files?.[0])} />
      <button type="button" className="btn sm" disabled={busy} onClick={() => input.current?.click()}><Icon name="upload" />{busy ? t("photoUploading") : src ? t("photoChange") : t("photoAdd")}</button>
      {src && <button type="button" className="btn ghost sm danger" disabled={busy} onClick={remove}><Icon name="x" />{t("photoRemove")}</button>}
    </div>
  );
}
