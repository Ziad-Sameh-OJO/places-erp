import { button, group, section, tab, type ModuleParts } from "./define.ts";

/** «الصفقات» */
export const deals: ModuleParts = {
  groups: { page: group("الصفحة", "The page"), drawer: group("تفاصيل الصفقة", "The deal's details") },
  parts: [
    tab("tabMine", "تاب إنجازاتي", "My achievements tab", { in: "page" }),
    tab("tabBoard", "تاب Done Deals board", "Done Deals board tab", { in: "page" }),
    tab("tabSheet", "تاب شيت الـ Done Deals", "Done Deals sheet tab", { in: "page" }),
    tab("tabAchievements", "تاب Achievements (ترتيب الكل)", "Achievements tab (everyone's ranking)", { in: "page" }),
    tab("tabDetails", "تاب تفاصيل الصفقات", "Deal details tab", { in: "page" }),
    section("secTiles", "كروت الأرقام (صافي · متوقع · باقي · كوميشن)", "Number tiles (net · expected · remaining · commission)", { in: "page" }),
    button("btnExport", "تصدير الصفقات والتفاصيل", "Export deals and details", { in: "page", needs: "export" }),
    section("drawerNotes", "الملاحظات والتنبيهات", "Notes and alarms", { in: "drawer" }),
    section("drawerCollections", "سجل التحصيل", "Collections history", { in: "drawer" }),
    section("drawerTcr", "الـ TCR والمطالبات (PDF)", "TCR and claims (PDF)", { in: "drawer" }),
    button("btnReview", "مراجعة الصفقة (موافقة · رفض)", "Review the deal (approve · reject)", { in: "drawer", needs: "approve" }),
    button("btnApproveSeller", "موافقة على البايع", "Approve the seller", { in: "drawer", needs: "approve", of: "inventory" }),
    button("btnNote", "ملاحظة على الصفقة", "Note on the deal", { in: "drawer", needs: "edit" }),
    button("btnCollect", "تسجيل تحصيل", "Record a collection", { in: "drawer", needs: "create", of: "finance" }),
    button("btnEditCollection", "تعديل التحصيل", "Edit a collection", { in: "drawer", needs: "edit", of: "finance" }),
    button("btnClaim", "طلب مطالبة", "Ask for a claim", { in: "drawer", needs: "create" }),
    button("btnCancel", "إلغاء الصفقة", "Cancel the deal", { in: "drawer", needs: "delete" }),
  ],
};
