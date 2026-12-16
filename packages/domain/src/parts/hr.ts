import { button, group, tab, type ModuleParts } from "./define.ts";

/** «الموارد البشرية» */
export const hr: ModuleParts = {
  groups: { page: group("التابات", "Tabs"), buttons: group("الزراير", "Buttons") },
  parts: [
    tab("tabToday", "حضور النهارده", "Today's attendance", { in: "page" }),
    tab("tabHistory", "التاريخ و Weekly Delay", "History and weekly delay", { in: "page" }),
    tab("tabLeaves", "الإجازات والأذونات", "Leaves and excuses", { in: "page" }),
    tab("tabBalances", "أرصدة الإجازات", "Leave balances", { in: "page" }),
    tab("tabPenalties", "الجزاءات و 1-to-1", "Penalties and 1-to-1", { in: "page" }),
    tab("tabSavings", "التوفير", "Savings", { in: "page" }),
    tab("tabIdeal", "الموظف المثالي و Employee Box", "Ideal employee and Employee Box", { in: "page" }),
    tab("tabEmployees", "الموظفين وملفاتهم", "Employees and their files", { in: "page" }),
    tab("tabCoverage", "تغطية الـ 1-to-1", "1-to-1 coverage", { in: "page" }),
    tab("tabCareer", "المسار الوظيفي", "Career path", { in: "page" }),
    tab("tabInsurance", "التأمينات", "Insurance", { in: "page" }),
    tab("tabWarnings", "الإنذارات", "Warnings", { in: "page", needs: "edit" }),
    tab("tabPip", "خطة التحسين", "Improvement plan", { in: "page", needs: "approve" }),
    button("btnAttendance", "تعديل الحضور والكومنتات وربط الأسماء", "Edit attendance, comments, match names", { in: "buttons", needs: "edit" }),
    button("btnAttendanceUpload", "رفع شيت البصمة", "Upload the fingerprint sheet", { in: "buttons", needs: "import" }),
    button("btnOneToOne", "تسجيل 1-to-1", "Record a 1-to-1", { in: "buttons", needs: "edit" }),
    button("btnEmployeeData", "تعديل بيانات الموظف وملفه", "Edit an employee's details and file", { in: "buttons", needs: "edit" }),
    button("btnCareerEdit", "تعديل المسار الوظيفي والتأمينات والتوفير", "Edit career path, insurance and savings", { in: "buttons", needs: "edit" }),
    button("btnPenalty", "جزاء وموافقة التوفير والبصمة المنسية", "Penalty, savings approval, forgotten fingerprint", { in: "buttons", needs: "approve" }),
    // client 16/12 (Nancy): HR's yes / no on a penalty a Team Leader proposed rides on «hr: edit», not on «approve»
    button("btnPenaltyDecide", "قبول ورفض الجزاءات المقترحة", "Accept and reject proposed penalties", { in: "buttons", needs: "edit" }),
    button("btnDelete", "المسح", "Delete", { in: "buttons", needs: "delete" }),
    button("btnExport", "التصدير", "Export", { in: "buttons", needs: "export" }),
  ],
};
