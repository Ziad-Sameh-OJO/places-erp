import { button, group, tab, type ModuleParts } from "./define.ts";

/** «الكولز» */
export const calls: ModuleParts = {
  groups: { page: group("الصفحة", "The page") },
  parts: [
    tab("tabInventory", "تاب من الانفنتوري", "From inventory tab", { in: "page" }),
    tab("tabOwn", "تاب زوّدتها بنفسي", "Added by me tab", { in: "page" }),
    tab("tabDrafts", "تاب Draft leads", "Draft leads tab", { in: "page" }),
    tab("tabApprovals", "تاب طلبات موافقة", "Approval requests tab", { in: "page", needs: "approve" }),
    button("btnRequestSheet", "اطلب شيت من الانفنتوري", "Ask inventory for a sheet", { in: "page", needs: "create", of: "tickets" }),
    button("btnUpload", "ارفع شيت", "Upload a sheet", { in: "page", needs: "edit" }),
    button("btnAddNumber", "+ رقم", "+ Number", { in: "page", needs: "edit" }),
    button("btnResult", "تسجيل نتيجة الكول وتحويله لليد", "Log a call result and turn it into a lead", { in: "page", needs: "edit" }),
    button("btnDraftMove", "تحويل الـ Draft لليدز", "Move a draft to leads", { in: "page", needs: "edit" }),
    button("btnApprove", "قبول ورفض الشيتات", "Approve and reject sheets", { in: "page", needs: "approve" }),
  ],
};
