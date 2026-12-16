import { button, group, tab, type ModuleParts } from "./define.ts";

/** «الإعدادات» */
export const master: ModuleParts = {
  groups: { page: group("الصفحة", "The page") },
  parts: [
    tab("tabLists", "تاب القوايم", "Lists tab", { in: "page" }),
    tab("tabStages", "تاب مراحل الليد", "Lead stages tab", { in: "page" }),
    tab("tabRules", "تاب المواعيد والقواعد", "Times and rules tab", { in: "page" }),
    tab("tabHolidays", "تاب الإجازات الرسمية", "Official holidays tab", { in: "page" }),
    tab("tabTemplates", "تاب قوالب المستندات", "Paper templates tab", { in: "page" }),
    tab("tabStamp", "تاب الختم والإمضا", "Stamp and signature tab", { in: "page" }),
    button("btnEdit", "تعديل الإعدادات", "Edit settings", { in: "page", needs: "edit" }),
  ],
};
