import { button, group, section, tab, type ModuleParts } from "./define.ts";

/** «مخزون الوحدات»: the sheet's tabs and buttons, and the unit's drawer */
export const inventory: ModuleParts = {
  groups: { list: group("الشيت", "The sheet"), drawer: group("تفاصيل الوحدة", "The unit's details") },
  parts: [
    tab("tabAll", "تاب الكل", "All tab", { in: "list" }),
    tab("tabRent", "تاب Rent", "Rent tab", { in: "list" }),
    tab("tabResale", "تاب Resale", "Resale tab", { in: "list" }),
    tab("tabIncome", "تاب Income", "Income tab", { in: "list" }),
    tab("tabPrimary", "تاب Primary", "Primary tab", { in: "list" }),
    tab("tabRented", "تاب Rented", "Rented tab", { in: "list" }),
    tab("tabSold", "تاب Sold", "Sold tab", { in: "list" }),
    section("secTiles", "كروت الأرقام", "Number tiles", { in: "list" }),
    section("secOptions", "List of options (اختيار وحدات للعميل)", "List of options (pick units for a client)", { in: "list" }),
    button("btnTeamKpis", "KPIs الفريق", "Team KPIs", { in: "list" }),
    button("btnListRequests", "طلبات الـ Lists", "List requests", { in: "list" }),
    button("btnOwnerAccess", "مين يشوف بيانات الملاك", "Who sees the owners' data", { in: "list" }),
    button("btnNew", "وحدة جديدة", "New unit", { in: "list", needs: "create" }),
    button("btnImport", "استيراد شيت وحدات", "Import a units sheet", { in: "list", needs: "import" }),
    button("btnExport", "تصدير الوحدات", "Export units", { in: "list", needs: "export" }),
    button("btnTeamTask", "مهمة للفريق", "Task for the team", { in: "list", needs: "approve" }),
    button("btnToCalls", "ابعت الوحدات للكولز", "Send units to calls", { in: "list", needs: "approve" }),
    button("btnAreaTabs", "تعديل تابات المناطق والإيجار", "Edit the area and rent tabs", { in: "list", needs: "edit" }),
    tab("drawerData", "تاب البيانات", "Details tab", { in: "drawer" }),
    tab("drawerPdf", "تاب PDF & slide", "PDF & slide tab", { in: "drawer" }),
    tab("drawerTasks", "تاب Tasks", "Tasks tab", { in: "drawer", of: "tasks" }),
    section("drawerPhotos", "الصور والـ Layout (عرض وتحميل)", "Photos and layout (view, download)", { in: "drawer" }),
    button("btnPhotosUpload", "رفع ومسح الصور والـ Layout", "Upload and delete photos and layout", { in: "drawer" }),
    button("btnEdit", "تعديل البيانات", "Edit details", { in: "drawer", needs: "edit" }),
    button("btnComplete", "استكمال الناقص والموقع", "Complete missing data and location", { in: "drawer", needs: "edit" }),
    button("btnOwnerUpdate", "تحديث بيانات المالك", "Update the owner", { in: "drawer", needs: "edit" }),
    button("btnCloseConfirm", "تأكيد الإقفال (Rented · Sold)", "Confirm a close (Rented · Sold)", { in: "drawer", needs: "edit" }),
    // client 29/11 · 14/12: Manar's «اتأجرت» / «اتباعت» for a unit closed outside us, its «مؤجرة لحد» and «اتفضت» (drawer and sheet)
    button("btnMarkClosed", "اتأجرت · اتباعت من برّه ومعاد الإيجار", "Rented · sold outside us, and the rent dates", { in: "drawer", needs: "edit" }),
    button("btnPdfConfirm", "تأكيد الـ PDF", "Confirm the PDF", { in: "drawer", needs: "approve" }),
    button("btnArchive", "أرشفة الوحدة", "Archive the unit", { in: "drawer", needs: "delete" }),
  ],
};
