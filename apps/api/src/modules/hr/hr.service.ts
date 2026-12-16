import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@places/db";
import type { EmployeeFile, EmployeeFilters, EmployeePatch, EmployeeRow, EmployeesView } from "@places/contracts";
import { allowedValue, asListValues, fromDecimal, localDate, openHrAction, tiersProblem, toDecimal } from "@places/domain";
import { LIST_DEFAULTS } from "@places/contracts";
import { AuditService } from "../../core/audit/audit.service";
import type { CurrentUser } from "../../core/auth/current-user.decorator";
import { HrRepository, type EmployeeRowDb, type Tx } from "./hr.repository";
import { hideEmployee, keepEmployee } from "./hr-fields";
import { LeavesService } from "./leaves.service";

type Run = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
const money = (v: { toFixed(n: number): string }) => toDecimal(fromDecimal(v.toFixed(2)));
/** What the employees list tells only on «الموظفين وملفاتهم» (client 16/12): pay and the deal with the company. */
const MONEY_FIELDS = ["salary", "target", "commissionPct", "quarterBonus", "payMethod", "partTime", "customTiers"] as const;

/**
 * M-05 · the employee file (7.1): salary, target, scheme, full / part-time (and whether a part-timer has deductions),
 * per-person deduction tiers, a fixed schedule, the leave balance. HR edits it (hr: edit); the Super Admin only views
 * (Q49 — the M-09 matrix gives admin hr: view / export). Every change is audited with its old and new values (Q50).
 */
@Injectable()
export class HrService {
  constructor(private readonly repo: HrRepository, private readonly audit: AuditService, private readonly leaves: LeavesService) {}

  /** The data scope as a filter on employees: all · my department · my team · me (M-09 2.7). */
  scope(me: CurrentUser): Prisma.EmployeeWhereInput {
    switch (me.grants.scope) {
      case "all": return {};
      case "dept": return me.department ? { department: me.department } : { userId: me.id };
      case "team": return { id: { in: me.teamIds } };
      case "own": return { userId: me.id };
    }
  }

  async list(me: CurrentUser, f: EmployeeFilters): Promise<EmployeesView> {
    // AND: the filters narrow the scope, never replace it (a department filter mustn't lift a department scope)
    const where: Prisma.EmployeeWhereInput = { AND: [
      this.scope(me),
      f.department ? { department: f.department } : {},
      f.q ? { OR: [{ name: { contains: f.q, mode: "insensitive" } }, { department: { contains: f.q, mode: "insensitive" } }, { jobTitle: { contains: f.q, mode: "insensitive" } }] } : {},
    ] };
    const [rows, deps] = await Promise.all([this.repo.employees(where), this.repo.departments(this.scope(me))]);
    // client 16/12 (Nancy): the other tabs read this list for its names only; without «الموظفين وملفاتهم» the money is left out
    const hidden = me.parts.open("hr", "tabEmployees") ? me.fields.hidden("hr") : new Set([...me.fields.hidden("hr"), ...MONEY_FIELDS]);
    const [last, open] = await this.repo.oneOnOnes(rows.map((e) => e.id));
    const day = (d: Date) => d.toISOString().slice(0, 10), today = localDate(new Date());
    const held = new Map(last.map((l) => [l.employeeId, l._max.heldOn ? day(l._max.heldOn) : null]));
    return {
      items: rows.map((e) => ({
        ...hideEmployee(this.row(e), hidden), lastOneOnOne: held.get(e.id) ?? null,
        hrAction: openHrAction(open.filter((o) => o.employeeId === e.id).map((o) => day(o.hrActionDue!)), today),
      })),
      departments: deps.map((d) => d.department),
    };
  }

  async file(me: CurrentUser, id: string): Promise<EmployeeFile> {
    const e = await this.repo.employee(id, this.scope(me));
    if (!e) throw new NotFoundException("الموظف مش موجود");
    return hideEmployee({ ...this.view(e), month: await this.month(e) }, me.fields.hidden("hr"));
  }

  async update(me: CurrentUser, id: string, sent: EmployeePatch, run: Run): Promise<EmployeeFile> {
    // M-09 field permissions: what the person may not change keeps its stored value (the form sends the whole file)
    const fixed = me.fields.fixed("hr");
    const stored = fixed.size ? await this.repo.employee(id, this.scope(me)) : null;
    const p = stored ? keepEmployee(sent, this.view(stored), fixed) : sent;
    if (p.deductionTiers) { const bad = tiersProblem(p.deductionTiers, (await this.repo.deductionRules()).graceMinutes); if (bad) throw new BadRequestException(bad); }
    if (fromDecimal(p.salary) < 0 || (p.target && fromDecimal(p.target) < 0)) throw new BadRequestException("المبالغ مابتبقاش بالسالب");
    const saved = await run(async (tx) => {
      const before = await this.repo.employee(id, this.scope(me), tx);
      if (!before) throw new NotFoundException("الموظف مش موجود");
      // client 2/12: «طريقة الدفع» is one of the payMethods list (an old, switched-off value stays allowed on whoever has it)
      if (p.payMethod) {
        const list = await tx.setting.findUnique({ where: { key: "payMethods" } });
        const items = list ? asListValues(list.value) : LIST_DEFAULTS.payMethods.map((value) => ({ value, active: true }));
        if (!allowedValue(items, p.payMethod, before.payMethod)) throw new BadRequestException("اختار طريقة الدفع من القايمة");
      }
      const data: Prisma.EmployeeUncheckedUpdateInput = {
        salary: p.salary,
        ...(p.target !== undefined ? { target: p.target } : {}),
        ...(p.commissionPct !== undefined ? { commissionPct: p.commissionPct } : {}),
        ...(p.quarterBonus !== undefined ? { quarterBonus: p.quarterBonus } : {}),
        ...(p.partTime !== undefined ? { partTime: p.partTime } : {}),
        ...(p.partTimeDeductions !== undefined ? { partTimeDeductions: p.partTimeDeductions } : {}),
        ...(p.leaveBalance !== undefined ? { leaveBalance: p.leaveBalance } : {}),
        ...(p.joinedAt !== undefined ? { joinedAt: p.joinedAt ? new Date(`${p.joinedAt}T00:00:00Z`) : null } : {}),
        ...(p.deductionTiers !== undefined ? { deductionTiers: p.deductionTiers ?? Prisma.DbNull } : {}),
        ...(p.fixedSchedule !== undefined ? { fixedSchedule: p.fixedSchedule || null } : {}),
        ...(p.payMethod !== undefined ? { payMethod: p.payMethod || null } : {}),
      };
      const after = await this.repo.update(id, data, tx);
      const b = this.view(before), a = this.view(after);
      const keys = ["salary", "target", "commissionPct", "quarterBonus", "partTime", "partTimeDeductions", "leaveBalance", "joinedAt", "deductionTiers", "fixedSchedule", "payMethod"] as const;
      const changed = keys.filter((k) => JSON.stringify(b[k]) !== JSON.stringify(a[k]));
      if (changed.length) await this.audit.record({ module: "hr", entity: "Employee", entityId: id, action: "update", userId: me.id,
        before: Object.fromEntries(changed.map((k) => [k, b[k]])), after: Object.fromEntries(changed.map((k) => [k, a[k]])) }, tx);
      return after;
    });
    return hideEmployee({ ...this.view(saved), month: await this.month(saved) }, me.fields.hidden("hr"));
  }

  /** 7.16 (demo empDrawer «الفايل»): the month's numbers on the file. */
  private async month(e: EmployeeRowDb): Promise<EmployeeFile["month"]> {
    const today = localDate(new Date());
    const [att, excuses, annual, advance] = await Promise.all([
      this.repo.attendanceMonth(e.id, today.slice(0, 7)), this.repo.excusesMonth(e.id, today.slice(0, 7)),
      this.leaves.annual({ id: e.id, leaveBalance: e.leaveBalance }, today.slice(0, 4)), this.repo.advanceOwed(e.userId),
    ]);
    return { ...att, excuses, leaveLeft: annual.left, leaveTotal: annual.total, advance: toDecimal(advance) };
  }

  private row(e: EmployeeRowDb): EmployeeRow {
    return { id: e.id, userId: e.userId, name: e.name, jobTitle: e.jobTitle, department: e.department, partTime: e.partTime,
      salary: money(e.salary), target: money(e.target), commissionPct: e.commissionPct.toFixed(2), quarterBonus: money(e.quarterBonus), leaveBalance: e.leaveBalance, customTiers: e.deductionTiers != null, payMethod: e.payMethod };
  }

  private view(e: EmployeeRowDb): Omit<EmployeeFile, "month"> {
    return { ...this.row(e), email: e.user.email, manager: e.manager, team: e.team, joinedAt: e.joinedAt ? e.joinedAt.toISOString().slice(0, 10) : null,
      partTimeDeductions: e.partTimeDeductions, deductionTiers: (e.deductionTiers as EmployeeFile["deductionTiers"]) ?? null, fixedSchedule: e.fixedSchedule };
  }
}
