import { z } from "zod";
import { ACTIONS, FIELD_MODES, MODULES } from "@places/domain";
import { CalendarDay, Id, Page } from "./common.ts";

/** M-09: at least 10 characters with letters and digits. */
export const Password = z.string().min(10, "10 حروف على الأقل").max(200)
  .refine((p) => /[A-Za-z؀-ۿ]/.test(p) && /\d/.test(p), "لازم حروف وأرقام");

export const Scope = z.enum(["own", "team", "dept", "all"]);
export const Tier = z.enum(["Super Admin", "Office Manager", "Operations Head", "Sales Director", "Team Leaders", "Executive Staff", "Department Head"]);
/** One module's actions; any action implies view, so the server normalises it. Empty = no access. */
export const ModuleActions = z.array(z.enum(ACTIONS)).max(ACTIONS.length);
export const Matrix = z.record(z.enum(MODULES), ModuleActions);
export type Matrix = z.infer<typeof Matrix>;

/** M-09 field permissions: one module's fields for a role, each «show», «read» or «hide» (fields not sent are shown). */
export const RoleFieldsInput = z.object({
  module: z.enum(MODULES, { errorMap: () => ({ message: "اختار الموديول" }) }),
  rules: z.record(z.string().max(60), z.enum(FIELD_MODES, { errorMap: () => ({ message: "اختار ظاهر أو قراية بس أو مخفي" }) })),
});
export type RoleFieldsInput = z.infer<typeof RoleFieldsInput>;
/** Client 14/12 · one person's field exceptions in a module: a mode, or null = back to what their roles give. */
export const PersonFieldsInput = z.object({
  module: RoleFieldsInput.shape.module,
  rules: z.record(z.string().max(60), z.enum(FIELD_MODES, { errorMap: () => ({ message: "اختار ظاهر أو قراية بس أو مخفي" }) }).nullable()),
});
export type PersonFieldsInput = z.infer<typeof PersonFieldsInput>;
/** A person's fields: what their roles give, their own exceptions, the result, and whether the reader may change them. */
export interface PersonFieldsView {
  fromRoles: Partial<Record<string, Record<string, "show" | "read" | "hide">>>;
  own: Partial<Record<string, Record<string, "show" | "read" | "hide">>>;
  effective: Partial<Record<string, Record<string, "show" | "read" | "hide">>>;
  editable: boolean;
}

/**
 * Client 16/12 (Nancy) · a page's parts (tab, section, button) for a role: each sent part opened (true) or closed
 * (false). Opening a part whose action the role doesn't have opens the action with that part alone.
 */
export const RolePartsInput = z.object({
  module: RoleFieldsInput.shape.module,
  parts: z.record(z.string().regex(/^[a-zA-Z]{1,40}$/), z.boolean()),
});
export type RolePartsInput = z.infer<typeof RolePartsInput>;
/** A person's part exceptions in a module: open, closed, or null = back to what their roles give. */
export const PersonPartsInput = z.object({
  module: RoleFieldsInput.shape.module,
  parts: z.record(z.string().regex(/^[a-zA-Z]{1,40}$/), z.boolean().nullable()),
});
export type PersonPartsInput = z.infer<typeof PersonPartsInput>;
/** A role's closed parts, module by module (a part not listed is open with its action). */
export interface RolePartsView { closed: Partial<Record<string, string[]>> }
/** A person's parts: what their roles open, their own exceptions, the open result, and whether the reader may change them. */
export interface PersonPartsView {
  fromRoles: Partial<Record<string, string[]>>;
  own: Partial<Record<string, Record<string, boolean>>>;
  effective: Partial<Record<string, string[]>>;
  editable: boolean;
}

export const UserInput = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email(),
  phone: z.string().trim().max(20).optional(),
  department: z.string().trim().min(1).max(60),
  role: Id,                        // primary role key
  extraRoles: z.array(Id).max(5).default([]),
  teamLeaderId: Id.nullish(),      // Employee id of the TL (sales)
  managerId: Id.nullish(),         // Employee id of the direct manager (M-09 3.1); empty = the TL
  endDate: z.coerce.date().nullish(), // last working day: the account stops by itself
  otpRequired: z.boolean().default(false),
});
export type UserInput = z.infer<typeof UserInput>;
/** An edit: a field the person may not see or change (M-09 field permissions) isn't in the form, so it may be left out. */
export const UserUpdate = UserInput.extend({ email: UserInput.shape.email.optional(), department: UserInput.shape.department.optional() });
export type UserUpdate = z.infer<typeof UserUpdate>;

/** LOCKED is shown while a 15-minute lock lasts (client 29/11); the account itself stays ACTIVE. */
export const UserStatus = z.enum(["INVITED", "ACTIVE", "LOCKED", "DISABLED"]);
export type UserStatus = z.infer<typeof UserStatus>;

export const UserFilters = Page.extend({
  q: z.string().max(80).optional(),
  status: UserStatus.optional(),
  role: Id.optional(),
  department: z.string().trim().max(60).optional(), // M-09 5.2: search by department
});
export type UserFilters = z.infer<typeof UserFilters>;
/** 12.13 · accounts per status, for the cards over «المستخدمين». */
export type UserStatusCounts = Record<UserStatus, number>;

/** Per-person exceptions: a module set here replaces what the person's roles give; null removes the exception. */
export const Overrides = z.record(z.enum(MODULES), ModuleActions.nullable());
export type Overrides = z.infer<typeof Overrides>;

export const RoleInput = z.object({
  label: z.string().trim().min(2).max(60),
  tier: Tier,
  scope: Scope,
  behavesLike: Id.optional(), // a new role works like a built-in one (home page, inboxes)
  copyFrom: Id.optional(),    // start with another role's matrix
});
export type RoleInput = z.infer<typeof RoleInput>;
export const RoleUpdate = RoleInput.omit({ copyFrom: true, behavesLike: true }).partial();
export type RoleUpdate = z.infer<typeof RoleUpdate>;

/** M-09 5.2: the log by module, by who did it (a User id) and by Cairo calendar days, both ends included. */
export const AuditFilters = Page.extend({
  module: z.string().max(30).optional(), entityId: Id.optional(), userId: Id.optional(), from: CalendarDay.optional(), to: CalendarDay.optional(),
});
export type AuditFilters = z.infer<typeof AuditFilters>;

export const Login = z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1).max(200) });
export const Otp = z.object({ email: z.string().trim().toLowerCase().email(), code: z.string().regex(/^\d{6}$/) });
export const SetPassword = z.object({ token: z.string().min(20).max(100), password: Password });
export const Forgot = z.object({ email: z.string().trim().toLowerCase().email() });
export const ChangePassword = z.object({ current: z.string().min(1).max(200), next: Password });
/** Client 17/12: the first sign-in on the default password: his own password, nothing else asked. */
export const FirstPassword = z.object({ next: Password });
export type FirstPassword = z.infer<typeof FirstPassword>;
/** client 14/12: «حسابي» — my photo, an image I just uploaded */
export const SetPhoto = z.object({ fileId: Id });
export type SetPhoto = z.infer<typeof SetPhoto>;

/** M-09 2.2 · 7.1: a leaver's open leads and tasks go to `to` (a user id) once their direct manager approves. */
export const HandoverInput = z.object({ to: Id });
export type HandoverInput = z.infer<typeof HandoverInput>;
export const HandoverDecision = z.object({ approve: z.boolean({ required_error: "وافق أو ارفض", invalid_type_error: "وافق أو ارفض" }) });
export type HandoverDecision = z.infer<typeof HandoverDecision>;
/** One request waiting for the signed-in manager, with how much work would move now. */
export interface HandoverRow { id: string; from: string; to: string; by: string; leads: number; tasks: number; createdAt: string }
