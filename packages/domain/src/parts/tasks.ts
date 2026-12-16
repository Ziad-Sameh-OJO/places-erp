import { button, group, tab, type ModuleParts } from "./define.ts";

/** «المهام» */
export const tasks: ModuleParts = {
  groups: { page: group("الصفحة", "The page") },
  parts: [
    tab("tabTeam", "مهام الفريق", "Team tasks", { in: "page" }),
    tab("tabExternal", "المهام الخارجية", "External tasks", { in: "page" }),
    button("btnNew", "مهمة جديدة (تصوير · Retouch · Resale · تسويق · للتيم)", "New task (shoot · retouch · resale · marketing · team)", { in: "page", needs: "create" }),
    button("btnTeamTask", "مهمة لفريق الانفنتوري", "Task for the inventory team", { in: "page", needs: "approve", of: "inventory" }),
    button("btnMove", "تحريك الكارت", "Move a card", { in: "page", needs: "edit" }),
    button("btnFolder", "فولدر صور المهمة", "The task's photo folder", { in: "page", needs: "edit" }),
  ],
};
