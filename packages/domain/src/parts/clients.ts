import { button, group, section, tab, type ModuleParts } from "./define.ts";

/** «العملاء» (the clients' side of «العملاء والملاك») */
export const clients: ModuleParts = {
  groups: { page: group("الصفحة", "The page"), drawer: group("تفاصيل العميل", "The client's details") },
  parts: [
    tab("tabList", "ليستة العملاء", "Clients list", { in: "page" }),
    section("secTiles", "كروت الأرقام", "Number tiles", { in: "page" }),
    section("secMerge", "طابور الدمج", "Merge queue", { in: "page", needs: "approve" }),
    button("btnExport", "تصدير العملاء", "Export clients", { in: "page", needs: "export" }),
    section("drawerUnits", "كارت الوحدات", "Units card", { in: "drawer" }),
    section("drawerHistory", "التاريخ", "History", { in: "drawer" }),
    button("btnLog", "تسجيل تواصل", "Log an interaction", { in: "drawer", needs: "create" }),
    button("btnConsent", "الموافقة وطلب المسح", "Consent and deletion request", { in: "drawer", needs: "create" }),
    button("btnMerge", "اقتراح دمج", "Suggest a merge", { in: "drawer", needs: "edit" }),
  ],
};
