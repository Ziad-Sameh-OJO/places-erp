import { button, group, section, type ModuleParts } from "./define.ts";

/** «المشتريات» */
export const procurement: ModuleParts = {
  groups: { page: group("الصفحة", "The page") },
  parts: [
    section("secList", "طلبات الشراء والأرقام", "Purchase requests and numbers", { in: "page" }),
    section("secBudget", "Budget لكل بند", "Budget per item", { in: "page" }),
    section("secCustody", "العهدة", "Custody", { in: "page" }),
    section("secAssets", "أصول المكتب وجدول الأوفيس بوي", "Office assets and office boys' rota", { in: "page" }),
    button("btnNew", "طلب شراء · دفع", "Purchase request · payment", { in: "page", needs: "create" }),
    button("btnDecide", "موافقة ورفض الطلبات", "Approve and reject requests", { in: "page", needs: "approve" }),
    button("btnSettle", "تسوية الطلب", "Settle a request", { in: "page", needs: "edit" }),
    button("btnAssets", "إضافة وتعديل الأصول والأوفيس بوي", "Add and edit assets and office boys", { in: "page", needs: "edit" }),
    button("btnCustodyCap", "حد العهدة", "Custody cap", { in: "page", needs: "edit", of: "finance" }),
    button("btnExport", "تصدير الطلبات", "Export requests", { in: "page", needs: "export" }),
  ],
};
