import { button, group, tab, type ModuleParts } from "./define.ts";

/** «التسويق» */
export const marketing: ModuleParts = {
  groups: { page: group("الصفحة", "The page") },
  parts: [
    tab("tabDashboard", "تاب Dashboard", "Dashboard tab", { in: "page" }),
    tab("tabCampaigns", "تاب الكامبينز", "Campaigns tab", { in: "page" }),
    tab("tabContent", "تاب Content plan", "Content plan tab", { in: "page" }),
    tab("tabBroadcast", "تاب Broadcast", "Broadcast tab", { in: "page" }),
    tab("tabNewUnits", "تاب وحدات جديدة", "New units tab", { in: "page" }),
    tab("tabDeals", "تاب الصفقات", "Deals tab", { in: "page" }),
    button("btnCampaign", "كامبين جديدة وأرقام الإعلانات", "New campaign and ad counts", { in: "page", needs: "create" }),
    button("btnCampaignEdit", "تعديل الكامبين وأسماء الصفحات", "Edit a campaign and page names", { in: "page", needs: "edit" }),
    button("btnCompetitors", "إضافة المنافسين", "Add competitors", { in: "page", needs: "create" }),
    button("btnPost", "بوست جديد وميديا", "New post and media", { in: "page", needs: "create" }),
    button("btnPostPublished", "اتنشر", "Mark as published", { in: "page", needs: "edit" }),
    button("btnBroadcast", "برودكاست جديد", "New broadcast", { in: "page", needs: "create" }),
    button("btnUnitDone", "وحدة جديدة · خلصت", "New unit · done", { in: "page", needs: "edit" }),
    button("btnApprove", "موافقة البوستات والبرودكاست وقوة المنافسين", "Approve posts, broadcasts and competitors' strength", { in: "page", needs: "approve" }),
    button("btnProfile", "الكومباني بروفايل واللوجوهات", "Company profile and logos", { in: "page", needs: "approve" }),
    button("btnDelete", "المسح", "Delete", { in: "page", needs: "delete" }),
  ],
};
