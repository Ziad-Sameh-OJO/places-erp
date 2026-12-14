import { z } from "zod";

/**
 * What can be uploaded (0.9): photos for units and IDs, PDFs for contracts and receipts. No size limit (client 14/12:
 * «متعملش تحديد للمساحه نهائي»): a phone's full-size photo or a big PDF goes up as it is.
 */
export const FILE_KINDS = {
  image: { mimes: ["image/jpeg", "image/png", "image/webp"], label: "الصورة" },
  pdf: { mimes: ["application/pdf"], label: "الملف" },
  /** 2.35 · AutoCAD drawings, for a unit's Layout file folder only (`folder: "layout"`) */
  drawing: { mimes: ["image/vnd.dwg", "image/vnd.dxf"], label: "ملف الـ DWG" },
  // 4.21 · a Content plan post's video (mp4 / mov): only with `purpose: "post"`, and only a post takes it (FilesService.attach)
  video: { mimes: ["video/mp4", "video/quicktime"], label: "الفيديو" },
  // «المستندات» (client, 25 Nov): a Word template, only with `purpose: "template"`, and only a template takes it
  word: { mimes: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"], label: "ملف الوورد" },
} as const;
export type FileKind = keyof typeof FILE_KINDS;
export const fileKind = (mime: string): FileKind | undefined =>
  (Object.keys(FILE_KINDS) as FileKind[]).find((k) => (FILE_KINDS[k].mimes as readonly string[]).includes(mime));
/** Browsers give a DWG / DXF no type (or octet-stream), and some phones a .docx too: it's named by its extension. */
export const uploadMime = (name: string, type: string): string =>
  /\.dwg$/i.test(name) ? "image/vnd.dwg" : /\.dxf$/i.test(name) ? "image/vnd.dxf" : /\.docx$/i.test(name) ? FILE_KINDS.word.mimes[0] : type;

/** Checked before any upload link is handed out; the size and type are checked again once the file is in storage. */
export const UploadRequest = z.object({
  name: z.string().trim().min(1, "اسم الملف ناقص").max(200, "اسم الملف طويل"),
  mime: z.string(),
  // the database keeps the size in an Int: 2 GB is as big as one file can be recorded (not a rule, a column)
  size: z.number({ invalid_type_error: "حجم الملف ناقص" }).int().positive("الملف فاضي").max(2_147_483_647, "الملف أكبر من 2 جيجا"),
  /** 2.35 · the only place a DWG / DXF may go */
  folder: z.literal("layout").optional(),
  /** what it's for: "post" also allows a video (4.21); "profile" the Company Profile's PDF (M-04); "sheets" a Word file too («Seats», client 29/11) */
  purpose: z.enum(["post", "profile", "template", "sheets"]).optional(),
}).superRefine((f, ctx) => {
  const kind = fileKind(f.mime);
  if (kind === "video" && f.purpose !== "post") return ctx.addIssue({ code: "custom", path: ["mime"], message: "نوع الملف مش مسموح · صور jpg/png/webp أو PDF" });
  if (!kind) return ctx.addIssue({ code: "custom", path: ["mime"], message: "نوع الملف مش مسموح · صور jpg/png/webp أو PDF" });
  if (kind === "word" && f.purpose !== "template" && f.purpose !== "sheets") return ctx.addIssue({ code: "custom", path: ["mime"], message: "ملفات الوورد لقوالب المستندات بس" });
  if (kind === "drawing" && f.folder !== "layout") return ctx.addIssue({ code: "custom", path: ["mime"], message: "ملفات الـ DWG / DXF لفولدر الـ Layout بس" });
});
export type UploadRequest = z.infer<typeof UploadRequest>;

/** The browser PUTs the bytes to `url` with exactly these headers, then calls complete. */
export interface UploadTicket { id: string; url: string; headers: Record<string, string>; expiresIn: number }
export interface StoredFile { id: string; name: string; mime: string; size: number; status: "PENDING" | "READY" | "REJECTED"; createdAt: string }
