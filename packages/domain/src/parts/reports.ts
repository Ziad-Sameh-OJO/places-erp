import { button, group, tab, type ModuleParts } from "./define.ts";

/** «التقارير والتارجت» */
export const reports: ModuleParts = {
  groups: { page: group("الصفحة", "The page") },
  parts: [
    tab("tabTargets", "تاب التارجت والـ Transactions", "Targets and transactions tab", { in: "page" }),
    tab("tabPlan", "تاب خطة التارجت", "Target plan tab", { in: "page" }),
    tab("tabTls", "تاب الـ Team Leaders", "Team Leaders tab", { in: "page" }),
    tab("tabPeople", "تاب تحليل الموظفين", "Employee analysis tab", { in: "page" }), // client 17/12
    tab("tabSchedules", "تاب التقارير ومواعيدها", "Reports and schedules tab", { in: "page" }),
    button("btnSendNow", "ابعت التقرير دلوقتي", "Send the report now", { in: "page" }),
    button("btnEditTarget", "تعديل التارجت والخطة", "Edit targets and the plan", { in: "page", needs: "edit" }),
    button("btnSchedules", "إضافة وتعديل مواعيد التقارير", "Add and edit report schedules", { in: "page", needs: "edit" }),
    button("btnApprove", "اعتماد التارجت", "Approve targets", { in: "page", needs: "approve" }),
  ],
};
