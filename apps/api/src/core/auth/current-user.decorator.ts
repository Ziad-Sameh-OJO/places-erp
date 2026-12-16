import { createParamDecorator, ExecutionContext } from "@nestjs/common";
import type { Grants, FieldAccess, FieldRules, PartAccess } from "@places/domain";

export interface CurrentUser { id: string; name: string; roles: string[]; roleLabels: string[]; email: string; emailNotifications: boolean; employeeId: string | null; grants: Grants;
  /** client 16/12: the tabs, sections and buttons of the pages this person may use */
  parts: PartAccess; fieldRules: FieldRules; fields: FieldAccess; ownerData: boolean; teamIds: string[]; department: string | null }
export const Me = createParamDecorator((_: unknown, ctx: ExecutionContext): CurrentUser => ctx.switchToHttp().getRequest().user);
