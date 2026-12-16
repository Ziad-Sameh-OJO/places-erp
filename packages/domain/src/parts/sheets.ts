import { button, group, section, type ModuleParts } from "./define.ts";

/** «Seats» · الحسابات */
export const sheets_accounts: ModuleParts = {
  groups: { page: group("الصفحة", "The page") },
  parts: [
    section("secGrid", "جدول الحسابات", "Accounts grid", { in: "page" }),
    section("secProfit", "الربحية", "Profitability", { in: "page" }),
    button("btnAdd", "إضافة صف وعمود", "Add a row and column", { in: "page", needs: "create" }),
    button("btnEdit", "تعديل الخانات والأعمدة", "Edit cells and columns", { in: "page", needs: "edit" }),
    button("btnDelete", "المسح", "Delete", { in: "page", needs: "delete" }),
    button("btnExport", "التصدير", "Export", { in: "page", needs: "export" }),
  ],
};
/** «Seats» · الفولدرز */
export const sheets_folders: ModuleParts = {
  groups: { page: group("الصفحة", "The page") },
  parts: [
    section("secFolders", "الفولدرز", "Folders", { in: "page" }),
    button("btnAdd", "فولدر جديد", "New folder", { in: "page", needs: "create" }),
    button("btnEdit", "تعديل الفولدر", "Edit a folder", { in: "page", needs: "edit" }),
    button("btnDelete", "المسح", "Delete", { in: "page", needs: "delete" }),
  ],
};
/** «Seats» · الكومباني بروفايل */
export const sheets_profile: ModuleParts = {
  groups: { page: group("الصفحة", "The page") },
  parts: [
    section("secProfile", "ملف الكومباني بروفايل", "Company profile file", { in: "page" }),
    section("secAvailability", "ملف الـ Availability", "Availability file", { in: "page" }),
    button("btnUpload", "رفع الملفات", "Upload the files", { in: "page", needs: "edit" }),
  ],
};
