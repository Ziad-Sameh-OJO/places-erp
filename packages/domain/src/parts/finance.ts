import { button, group, tab, type ModuleParts } from "./define.ts";

/** «المالية» */
export const finance: ModuleParts = {
  groups: { page: group("التابات", "Tabs"), buttons: group("الزراير", "Buttons") },
  parts: [
    tab("tabDashboard", "Dashboard", "Dashboard", { in: "page" }),
    tab("tabCash", "الخزن والحركات", "Cash boxes and moves", { in: "page" }),
    tab("tabAdvances", "العهد والسلف", "Custody and advances", { in: "page" }),
    tab("tabJournal", "القيود", "Journal entries", { in: "page" }),
    tab("tabBills", "الفواتير الثابتة", "Fixed bills", { in: "page" }),
    tab("tabClaims", "المطالبات", "Claims", { in: "page" }),
    tab("tabIncome", "قايمة الدخل", "Income statement", { in: "page" }),
    tab("tabBalance", "الميزانية العمومية", "Balance sheet", { in: "page" }),
    tab("tabBudget", "البادجت", "Budget", { in: "page" }),
    tab("tabCollections", "التحصيلات", "Collections", { in: "page" }), // client 17/12: back, under finance, without the contracts
    tab("tabCostCenter", "Cost Center", "Cost Center", { in: "page" }),
    tab("tabTcrs", "الـ TCRs", "TCRs", { in: "page" }),
    tab("tabPayroll", "المرتبات والعمولات", "Payroll and commissions", { in: "page" }),
    tab("tabAccounts", "شجرة الحسابات", "Chart of accounts", { in: "page" }),
    button("btnMoves", "حركات الخزنة والافتتاحي والدولار", "Cash moves, opening balances, USD", { in: "buttons", needs: "create" }),
    button("btnJournal", "قيد جديد", "New journal entry", { in: "buttons", needs: "create" }),
    button("btnPay", "دفع الفواتير والمشتريات", "Pay bills and purchases", { in: "buttons", needs: "create" }),
    button("btnPayroll", "تشغيل المرتبات والعمولات والمكافآت", "Run payroll, commissions and rewards", { in: "buttons", needs: "create" }),
    button("btnAccounts", "إضافة ومسح الحسابات", "Add and delete accounts", { in: "buttons", needs: "create" }),
    button("btnEdit", "تعديل البادجت والفواتير والمرتبات والـ TCR", "Edit budget, bills, payroll and TCRs", { in: "buttons", needs: "edit" }),
    button("btnPost", "ترحيل القيود وقفل الفترة والسنة", "Post entries, close the period and year", { in: "buttons", needs: "approve" }),
    // client 16/12 (Nancy): the «اتراجع» tick on an automatic entry (client 2/12) rides on «finance: edit», a part of its own
    button("btnReview", "علامة «اتراجع» على القيود الأوتوماتيك", "Mark automatic entries reviewed", { in: "buttons", needs: "edit" }),
    button("btnClaims", "إصدار ورفض المطالبات", "Issue and reject claims", { in: "buttons", needs: "approve" }),
    button("btnExport", "التصدير", "Export", { in: "buttons", needs: "export" }),
  ],
};
