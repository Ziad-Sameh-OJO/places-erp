/**
 * client 14/12 «ملفات الشركة»: the Company Profile, the Market Survey, the Seller and Buyer agreements… Manar (the
 * Inventory Manager) and Rahma (the Marketing Manager) upload them and choose who sees each one; the Super Admin can
 * too. Pure rules: the API puts the same audience into its query.
 */

/** Who uploads the company's files and decides who sees them. */
export const COMPANY_FILE_KEEPERS = ["inventory", "marketing", "admin"] as const;
export const keepsCompanyFiles = (roles: readonly string[]): boolean => roles.some((r) => (COMPANY_FILE_KEEPERS as readonly string[]).includes(r));

/** A file's audience: everyone, some roles, some people (user ids), or a mix of roles and people. */
export interface CompanyFileAudience { everyone: boolean; roles: readonly string[]; userIds: readonly string[] }

/** Whether this person sees the file: the keepers see every one; the rest when the audience names them or their role. */
export function seesCompanyFile(f: CompanyFileAudience, me: { id: string; roles: readonly string[] }): boolean {
  return keepsCompanyFiles(me.roles) || f.everyone || f.userIds.includes(me.id) || f.roles.some((r) => me.roles.includes(r));
}

/** Why the audience can't be saved, or null: a file nobody but the keepers would see is a mistake. */
export function audienceProblem(a: CompanyFileAudience): string | null {
  return a.everyone || a.roles.length || a.userIds.length ? null : "اختار مين يشوف الملف"; // i18n-part: shown by the API
}
