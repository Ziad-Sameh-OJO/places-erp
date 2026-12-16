import { button, group, section, tab, type ModuleParts } from "./define.ts";

/** «الملاك» (the owners' side of «العملاء والملاك») */
export const owners: ModuleParts = {
  groups: { page: group("الصفحة", "The page"), drawer: group("تفاصيل المالك", "The owner's details") },
  parts: [
    tab("tabList", "ليستة الملاك", "Owners list", { in: "page" }),
    section("secStale", "الملاك اللي محتاجين تحديث", "Owners due an update", { in: "page" }),
    button("btnExport", "تصدير الملاك", "Export owners", { in: "page", needs: "export" }),
    section("drawerUnits", "كارت الوحدات", "Units card", { in: "drawer" }),
    section("drawerHistory", "التاريخ", "History", { in: "drawer" }),
    button("btnLog", "تسجيل تواصل", "Log an interaction", { in: "drawer", needs: "create" }),
    button("btnConsent", "الموافقة وطلب المسح", "Consent and deletion request", { in: "drawer", needs: "create" }),
    // the owners' number tiles (the owners' count, «الاتنين»): «الملاك» alone opens the page without «العملاء» (client 14/12)
    section("secTiles", "كروت الأرقام", "Number tiles", { in: "page" }),
  ],
};
