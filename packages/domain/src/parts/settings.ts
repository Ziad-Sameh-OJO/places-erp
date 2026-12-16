import { button, group, tab, type ModuleParts } from "./define.ts";

/** «قواعد الليدز والتوزيع» */
export const settings: ModuleParts = {
  groups: { page: group("الصفحة", "The page") },
  parts: [
    tab("tabRouting", "تاب التوزيع", "Routing tab", { in: "page" }),
    tab("tabSla", "تاب المواعيد والـ SLA", "Times and SLA tab", { in: "page" }),
    tab("tabNoAnswer", "تاب No Answer", "No Answer tab", { in: "page" }),
    tab("tabTakenBack", "تاب Taken back", "Taken back tab", { in: "page" }),
    tab("tabShowing", "تاب Showing و Meeting", "Showing and Meeting tab", { in: "page" }),
    tab("tabClosing", "تاب الإقفال", "Closing tab", { in: "page" }),
    button("btnEditRouting", "تعديل التوزيع والروتيشن", "Edit routing and rotation", { in: "page", needs: "edit" }),
    button("btnEditRules", "تعديل القواعد والمواعيد", "Edit the rules and times", { in: "page", needs: "edit" }),
  ],
};
