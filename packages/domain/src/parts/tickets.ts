import { button, group, section, tab, type ModuleParts } from "./define.ts";

/** «التذاكر» */
export const tickets: ModuleParts = {
  groups: { page: group("الصفحة", "The page") },
  parts: [
    tab("tabMine", "تاب طلباتي", "My requests tab", { in: "page" }),
    tab("tabForMe", "تاب تيكتات ليا", "Tickets for me tab", { in: "page" }),
    tab("tabLate", "تاب متأخرة", "Late tab", { in: "page" }),
    tab("tabClosed", "تاب اتقفلت", "Closed tab", { in: "page" }),
    tab("tabAll", "تاب الكل", "All tab", { in: "page" }),
    tab("tabDept", "تاب مسندة لقسمي", "My department's tab", { in: "page" }),
    section("secTiles", "كروت الأرقام", "Number tiles", { in: "page" }),
    section("secResponse", "نسبة الرد", "Response rate", { in: "page", needs: "view", of: "reports" }),
    button("btnNew", "تذكرة جديدة", "New ticket", { in: "page", needs: "create" }),
    button("btnHandle", "الرد والتحويل والقفل", "Reply, transfer and close", { in: "page", needs: "edit" }),
  ],
};
