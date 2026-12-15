import { z } from "zod";
import { Id } from "./common.ts";

/**
 * client 14/12 «ملفات الشركة»: the Company Profile, the Market Survey, the Seller / Buyer agreements… Manar and Rahma
 * upload them and choose who sees each one (everyone, roles, people).
 */
export const CompanyFileAudienceInput = z.object({
  title: z.string({ required_error: "اكتب اسم الملف" }).trim().min(2, "اسم الملف قصير").max(120, "اسم الملف طويل"),
  everyone: z.boolean().default(false),
  roles: z.array(z.string().trim().min(1).max(40)).max(50).default([]),
  userIds: z.array(Id).max(300).default([]),
});
export type CompanyFileAudienceInput = z.infer<typeof CompanyFileAudienceInput>;
export const CompanyFileInput = CompanyFileAudienceInput.extend({ fileId: Id });
export type CompanyFileInput = z.infer<typeof CompanyFileInput>;

export interface CompanyFileView {
  id: string; title: string; fileName: string; mime: string; size: number;
  everyone: boolean; roles: string[]; userIds: string[]; by: string; createdAt: string;
}
export interface CompanyFilesView {
  items: CompanyFileView[];
  /** Manar, Rahma (and the Super Admin): upload, change who sees, remove — with the roles and people to pick from */
  manage: { roles: { key: string; label: string }[]; people: { id: string; name: string; role: string }[] } | null;
}
