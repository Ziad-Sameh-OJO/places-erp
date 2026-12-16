import { button, group, tab, type ModuleParts } from "./define.ts";

/** «الأدوار والصلاحيات» */
export const access: ModuleParts = {
  groups: { page: group("الصفحة", "The page") },
  parts: [
    tab("tabRoles", "تاب الأدوار والصلاحيات", "Roles and permissions tab", { in: "page" }),
    tab("tabUsers", "تاب المستخدمين", "Users tab", { in: "page" }),
    tab("tabAudit", "تاب Audit Log", "Audit Log tab", { in: "page" }),
    button("btnPersonPerms", "صلاحيات شخص (استثناء)", "One person's permissions (exception)", { in: "page" }),
    button("btnUserNew", "حساب جديد ونقل الشغل والإيقاف", "New account, handover and stopping", { in: "page", needs: "create" }),
    button("btnUserEdit", "تعديل الحساب (فتح · تفعيل · باسورد · الداشبورد)", "Edit an account (unlock · enable · password · dashboard)", { in: "page", needs: "edit" }),
    button("btnRoleEdit", "إضافة وتعديل الأدوار وصلاحياتها", "Add and edit roles and their permissions", { in: "page", needs: "edit" }),
    button("btnRoleDelete", "مسح دور", "Delete a role", { in: "page", needs: "delete" }),
    button("btnExport", "تصدير المستخدمين والـ Audit Log", "Export users and the Audit Log", { in: "page", needs: "export" }),
  ],
};
