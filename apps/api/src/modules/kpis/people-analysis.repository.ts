import { Inject, Injectable } from "@nestjs/common";
import type { Prisma, PrismaClient } from "@places/db";
import { PRISMA } from "../../core/database/database.module";

type Range = { from: Date; to: Date; fromDay: Date; toDay: Date };
const ACTIVE = { user: { status: "ACTIVE" as const } };

/** Client 17/12 «تحليل الموظفين»: Prisma only — one employee's records over a period. */
@Injectable()
export class PeopleAnalysisRepository {
  constructor(@Inject(PRISMA) private readonly db: PrismaClient) {}

  people(scope: Prisma.EmployeeWhereInput) {
    return this.db.employee.findMany({
      where: { AND: [scope, ACTIVE] }, orderBy: { name: "asc" },
      select: { id: true, name: true, jobTitle: true, department: true, team: true, teamLeader: { select: { name: true } } },
    });
  }

  person(scope: Prisma.EmployeeWhereInput, id: string) {
    return this.db.employee.findFirst({
      where: { AND: [scope, { id }] },
      select: {
        id: true, userId: true, name: true, jobTitle: true, department: true, team: true, joinedAt: true, leaveBalance: true,
        teamLeader: { select: { name: true } }, manager: { select: { name: true } },
        user: { select: { roles: { select: { role: { select: { key: true } } } } } },
        teamMembers: { where: ACTIVE, select: { id: true, name: true }, orderBy: { name: "asc" } },
      },
    });
  }

  /** Everything about him in the period, in one round. */
  records(e: { id: string; userId: string }, r: Range) {
    const at = { gte: r.from, lt: r.to }, days = { gte: r.fromDay, lte: r.toDay };
    return Promise.all([
      this.db.attendanceDay.findMany({ where: { employeeId: e.id, day: days }, select: { day: true, kind: true, lateMinutes: true, deduction: true } }),
      // a leave that touches the period
      this.db.leaveRequest.findMany({ where: { employeeId: e.id, status: { not: "REJECTED" }, fromDay: { lte: r.toDay }, toDay: { gte: r.fromDay } }, select: { type: true, days: true, status: true } }),
      this.db.penalty.count({ where: { employeeId: e.id, status: "approved", day: days } }),
      this.db.warning.count({ where: { employeeId: e.id, status: "issued", issuedAt: at } }),
      this.db.ticket.count({ where: { fromUserId: e.userId, createdAt: at } }),
      this.db.ticket.findMany({ where: { assignees: { some: { userId: e.userId } }, createdAt: at }, select: { status: true, createdAt: true, firstReplyAt: true } }),
      this.db.ticket.count({ where: { assignees: { some: { userId: e.userId } }, status: { in: ["Open", "In Progress"] } } }),
      this.db.task.findMany({ where: { toUserId: e.userId, dueOn: days }, select: { status: true, dueOn: true, doneAt: true } }),
      this.db.leadCall.findMany({ where: { byUserId: e.userId, at }, select: { at: true } }),
      this.db.leadVisit.findMany({ where: { byUserId: e.userId, outcome: "done", at }, select: { at: true, kind: true } }),
    ]);
  }

  /** A salesperson's leads: the ones he holds now by stage, the new ones he got in the period, units and activities. */
  sales(employeeId: string, r: Range) {
    const at = { gte: r.from, lt: r.to };
    return Promise.all([
      this.db.lead.groupBy({ by: ["stage"], where: { assignedToId: employeeId }, _count: { _all: true } }),
      this.db.lead.count({ where: { assignedToId: employeeId, arrivedAt: at } }),
      this.db.unit.count({ where: { agentId: employeeId, createdAt: at, archivedAt: null } }),
      this.db.salesActivity.groupBy({ by: ["kind"], where: { employeeId, status: "done", at }, _count: { _all: true } }),
    ]);
  }

  oneOnOnes(employeeIds: string[], r: Range) {
    return employeeIds.length ? this.db.oneOnOne.findMany({ where: { employeeId: { in: employeeIds }, heldOn: { gte: r.fromDay, lte: r.toDay } }, select: { employeeId: true, heldOn: true }, orderBy: { heldOn: "desc" } }) : Promise.resolve([]);
  }
}
