import { button, group, section, type ModuleParts } from "./define.ts";

/** «الإشعارات والإيميل» */
export const integrations: ModuleParts = {
  groups: { page: group("الصفحة", "The page") },
  parts: [
    section("secSender", "المرسل وتجربة الإيميل", "Sender and test email", { in: "page" }),
    section("secRules", "جدول الإشعارات", "Notifications table", { in: "page" }),
    section("secServer", "سيرفر الإيميل", "Mail server", { in: "page", needs: "edit" }),
    section("secLog", "سجل الإيميلات", "Mail log", { in: "page", needs: "edit" }),
    button("btnRules", "تعديل الإشعارات", "Edit notifications", { in: "page", needs: "edit" }),
  ],
};
