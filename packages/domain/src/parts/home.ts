import { group, section, type ModuleParts } from "./define.ts";

/**
 * «مهامي النهارده» and the Dashboard: each block / card on its own. A card that shows another page's data also needs
 * that page (its `of`), as it does today.
 */
export const home: ModuleParts = {
  groups: { home: group("مهامي النهارده", "My tasks today"), dashboard: group("الداشبورد", "Dashboard") },
  parts: [
    section("secSearch", "البحث والأرقام فوق", "Search and the numbers on top", { in: "home" }),
    section("secInbox", "سطور مهامي النهارده", "Today's task lines", { in: "home" }),
    section("secAsked", "المطلوب مني والتصوير النهارده", "Asked of me and today's shoots", { in: "home" }),
    section("secDoneDeals", "كارت Done Deals", "Done Deals card", { in: "home", of: "marketing" }),
    section("secCompanyFiles", "ملفات الشركة والكومباني بروفايل", "Company files and profile", { in: "home" }),
    section("secBroadcasts", "البرودكاست والمناسبات", "Broadcasts and fun days", { in: "home" }),
    section("secNotifications", "آخر الإشعارات والـ Checklists", "Latest notifications and checklists", { in: "home" }),
    section("dashMine", "كارتي (الهيرو ومؤشراتي)", "My card (hero and my KPIs)", { in: "dashboard" }),
    section("dashLeads", "أرقام الليدز والمراحل والتارجت", "Lead numbers, stages and targets", { in: "dashboard", of: "leads" }),
    section("dashTeams", "الفرق والترتيب والفانل", "Teams, ranking and funnel", { in: "dashboard", of: "leads" }),
    section("dashAttention", "المحتاج متابعة (ليدز واقفة)", "Needs attention (idle leads)", { in: "dashboard", of: "leads" }),
    section("dashCollections", "التحصيل", "Collections", { in: "dashboard", of: "contracts" }),
    section("dashMoney", "الفلوس والخزنة والسلف", "Money, cash and advances", { in: "dashboard", of: "finance" }),
    section("dashInventory", "المخزون", "Inventory", { in: "dashboard", of: "inventory" }),
    section("dashMarketing", "التسويق والكامبينز", "Marketing and campaigns", { in: "dashboard", of: "marketing" }),
    section("dashPurchases", "المشتريات", "Purchases", { in: "dashboard", of: "procurement" }),
    section("dashPenalties", "الجزاءات", "Penalties", { in: "dashboard", of: "hr" }),
    section("dashKpis", "نسب الـ KPI", "KPI percentages", { in: "dashboard", of: "kpis" }),
    section("dashOffice", "الحضور ومهام الفريق والزيارات (Office Manager)", "Attendance, team tasks and visits (Office Manager)", { in: "dashboard" }),
    section("dashSeats", "Seats المستحقة", "Seats due", { in: "dashboard", of: "sheets_accounts" }),
    // the TL's page: the leaves and excuses waiting for him (client 2/12), a card of its own
    section("dashApprovals", "الإجازات والأذونات المستنياه (التيم ليدر)", "Leaves and excuses waiting for him (Team Leader)", { in: "dashboard" }),
  ],
};
