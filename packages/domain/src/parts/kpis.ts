import { button, group, tab, type ModuleParts } from "./define.ts";

/** «مؤشرات الأداء» (everyone's own card stays theirs on the Dashboard whatever is set here) */
export const kpis: ModuleParts = {
  groups: { page: group("الصفحة", "The page") },
  parts: [
    tab("tabMine", "تاب كارتي", "My card tab", { in: "page" }),
    tab("tabTeam", "تاب فريقي", "My team tab", { in: "page" }),
    tab("tabCompany", "تاب كل الشركة", "Whole company tab", { in: "page" }),
    tab("tabReports", "تاب التقارير والتغييرات", "Reports and changes tab", { in: "page" }),
    tab("tabPast", "تاب أرباع فاتت", "Past quarters tab", { in: "page" }),
    tab("tabSettings", "تاب الإعدادات (المتابعين والشرايح والشيت)", "Settings tab (watchers, bands, sheet)", { in: "page", needs: "edit" }),
    button("btnManage", "تعديل بنود الكارت", "Edit a card's items", { in: "page", needs: "edit" }),
    button("btnPay", "صرف الـ KPI", "Pay the KPI", { in: "page", needs: "edit" }),
    button("btnClose", "قفل الربع واعتماد الشيتات", "Close the quarter and approve sheets", { in: "page", needs: "approve" }),
  ],
};
