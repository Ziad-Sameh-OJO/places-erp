import { group, tab, type ModuleParts } from "./define.ts";

/** «المستندات»: one tab per action already (client 2/12) */
export const papers: ModuleParts = {
  groups: { page: group("الصفحة", "The page") },
  parts: [
    tab("tabMine", "تاب مستنداتي", "My papers tab", { in: "page" }),
    tab("tabRequest", "تاب طلب مستند", "Request a paper tab", { in: "page", needs: "create" }),
    tab("tabToPrepare", "تاب مطلوب مني", "To prepare tab", { in: "page", needs: "edit" }),
    tab("tabToApprove", "تاب مستنية موافقتي", "Waiting for my approval tab", { in: "page", needs: "approve" }),
    tab("tabTypes", "تاب أنواع المستندات", "Paper types tab", { in: "page", needs: "import" }),
  ],
};
