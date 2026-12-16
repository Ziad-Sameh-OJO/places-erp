import { button, group, section, tab, type ModuleParts } from "./define.ts";

/** «Not Active Inventory» */
export const notactive: ModuleParts = {
  groups: { page: group("الصفحة", "The page") },
  parts: [
    section("secFiles", "الفايلات والفولدرز", "Files and folders", { in: "page" }),
    tab("tabSheets", "تابات الشيت (All Sheet وكل حالة)", "Sheet tabs (All Sheet and each status)", { in: "page" }),
    button("btnFile", "رفع شيت وفايل جديد وإعادة التسمية", "Upload a sheet, new file, rename", { in: "page", needs: "import" }),
    button("btnStatus", "تغيير حالة الصف", "Change a row's status", { in: "page", needs: "edit" }),
    button("btnAssign", "توزيع الفايلات والصفوف", "Assign files and rows", { in: "page", needs: "approve" }),
    button("btnToCalls", "ابعت للكولز", "Send to calls", { in: "page", needs: "approve" }),
  ],
};
