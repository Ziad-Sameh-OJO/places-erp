import { Inject, Injectable } from "@nestjs/common";
import type { Prisma, PrismaClient } from "@places/db";
import type { ContractFilters } from "@places/contracts";
import { PRISMA } from "../../core/database/database.module";

export const CONTRACT_ROW = {
  id: true, code: true, startsOn: true, endsOn: true, value: true, escalation: true, status: true, fileId: true, createdAt: true,
  endedOn: true, endReason: true, penalty: true, pendingValue: true, pendingReason: true, pendingById: true, pendingAt: true,
  kind: true, language: true, currency: true, signedOn: true, terms: true, parties: true, address: true, space: true, activatedAt: true, createdById: true,
  deal: { select: { id: true, code: true, company: true, leadId: true, unit: { select: { id: true, code: true } } } },
  installments: {
    select: {
      id: true, dueOn: true, amount: true, paid: true, kind: true,
      payments: { select: { id: true, amount: true, paidOn: true, rate: true, amountEgp: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
    },
    orderBy: [{ dueOn: "asc" }, { id: "asc" }],
  },
} satisfies Prisma.ContractSelect;
const PAYMENT = {
  id: true, amount: true, paidOn: true, amountEgp: true,
  installment: {
    select: {
      id: true, dueOn: true, payments: { select: { id: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
      contract: { select: { id: true, code: true, currency: true, installments: { select: { id: true }, orderBy: [{ dueOn: "asc" }, { id: "asc" }] }, deal: { select: { company: true, location: true, unit: { select: { code: true } } } } } },
    },
  },
} satisfies Prisma.InstallmentPaymentSelect;
export type PaymentRecord = Prisma.InstallmentPaymentGetPayload<{ select: typeof PAYMENT }>;
export type ContractRecord = Prisma.ContractGetPayload<{ select: typeof CONTRACT_ROW }>;

/** Prisma only (M-11). The data scope comes in as a `where` built by the service. */
@Injectable()
export class ContractsRepository {
  constructor(@Inject(PRISMA) private readonly db: PrismaClient) {}

  list(scope: Prisma.ContractWhereInput, f: ContractFilters, extra: Prisma.ContractWhereInput) {
    const where: Prisma.ContractWhereInput = { AND: [scope, extra, search(f.q)] };
    return this.db.$transaction([
      this.db.contract.findMany({ where, select: CONTRACT_ROW, orderBy: [{ endsOn: "asc" }, { id: "asc" }], skip: (f.page - 1) * f.pageSize, take: f.pageSize }),
      this.db.contract.count({ where }),
    ]);
  }

  detail(scope: Prisma.ContractWhereInput, id: string, tx: Prisma.TransactionClient = this.db) {
    return tx.contract.findFirst({ where: { AND: [scope, { id }] }, select: CONTRACT_ROW });
  }

  /** Everything the summary counts, in scope (contracts are few: one per deal). */
  forSummary(scope: Prisma.ContractWhereInput) {
    return this.db.contract.findMany({ where: scope, select: CONTRACT_ROW });
  }

  /** The month's installments and contract ends (M-11 5.3 calendar). */
  month(scope: Prisma.ContractWhereInput, from: Date, to: Date) {
    return this.db.$transaction([
      this.db.installment.findMany({
        where: { dueOn: { gte: from, lte: to }, contract: scope },
        select: { dueOn: true, amount: true, paid: true, contract: { select: { id: true, code: true, currency: true, deal: { select: { company: true } } } } }, orderBy: { dueOn: "asc" },
      }),
      // a sale has no end to renew (client 29/11): only rent ends are on the calendar
      this.db.contract.findMany({ where: { AND: [scope, { kind: "rent", endsOn: { gte: from, lte: to } }] }, select: { id: true, code: true, endsOn: true, currency: true, deal: { select: { company: true } } } }),
    ]);
  }

  update(tx: Prisma.TransactionClient, id: string, data: Prisma.ContractUncheckedUpdateInput) {
    return tx.contract.update({ where: { id }, data, select: { id: true } });
  }

  /** M-11 3.3 «اتجدد»: the running contract whose renewal alert opened this lead. */
  renewedBy(tx: Prisma.TransactionClient, leadId: string) {
    return tx.contract.findFirst({ where: { renewalLeadId: leadId, status: "ACTIVE" }, select: { id: true, code: true } });
  }

  setInstallmentAmount(tx: Prisma.TransactionClient, id: string, amount: string) {
    return tx.installment.update({ where: { id }, data: { amount } });
  }

  async userName(userId: string) {
    return (await this.db.employee.findUnique({ where: { userId }, select: { name: true } }))?.name ?? null;
  }

  existsForDeal(dealId: string) {
    return this.db.contract.count({ where: { dealId } });
  }

  nextCode(tx: Prisma.TransactionClient) {
    return tx.$queryRaw<Array<{ n: bigint }>>`SELECT nextval('finance.contract_code_seq') AS n`; // created by the 6.1 migration
  }

  create(tx: Prisma.TransactionClient, data: Prisma.ContractUncheckedCreateInput) {
    return tx.contract.create({ data, select: { id: true, code: true } });
  }

  /** «ارفع العقد»: REQUESTED → ACTIVE only if nobody uploaded it meanwhile. */
  activate(tx: Prisma.TransactionClient, id: string, data: Prisma.ContractUncheckedUpdateManyInput) {
    return tx.contract.updateMany({ where: { id, status: "REQUESTED" }, data: { ...data, status: "ACTIVE" } });
  }

  addInstallments(tx: Prisma.TransactionClient, data: Prisma.InstallmentCreateManyInput[]) {
    return tx.installment.createMany({ data });
  }

  /** An installment in scope, with what the payment and its audit need (read inside the payment's transaction). */
  installment(tx: Prisma.TransactionClient, scope: Prisma.ContractWhereInput, id: string) {
    return tx.installment.findFirst({ where: { id, contract: scope }, select: { id: true, dueOn: true, amount: true, paid: true, contractId: true, contract: { select: { currency: true } } } });
  }

  /** paid += amount, only if nobody paid meanwhile (two clicks never add the same payment twice). */
  setPaid(tx: Prisma.TransactionClient, id: string, before: Prisma.Decimal, after: string) {
    return tx.installment.updateMany({ where: { id, paid: before }, data: { paid: after } });
  }

  addPayment(tx: Prisma.TransactionClient, data: Prisma.InstallmentPaymentUncheckedCreateInput) {
    return tx.installmentPayment.create({ data, select: { id: true } });
  }

  /** A payment in scope with its contract (the receipt). */
  payment(scope: Prisma.ContractWhereInput, id: string) {
    return this.db.installmentPayment.findFirst({ where: { id, installment: { contract: scope } }, select: PAYMENT });
  }

  /** The month's payments, and the installments that fell due in it (M-11 6.1 «تقرير التحصيل»). */
  collections(scope: Prisma.ContractWhereInput, from: Date, to: Date) {
    return this.db.$transaction([
      this.db.installmentPayment.findMany({ where: { paidOn: { gte: from, lte: to }, installment: { contract: scope } }, select: PAYMENT, orderBy: [{ paidOn: "asc" }, { createdAt: "asc" }] }),
      // pounds and dollars apart (client 29/11)
      this.db.installment.aggregate({ where: { dueOn: { gte: from, lte: to }, contract: { AND: [scope, { currency: { not: "USD" } }] } }, _sum: { amount: true } }),
      this.db.installment.aggregate({ where: { dueOn: { gte: from, lte: to }, contract: { AND: [scope, { currency: "USD" }] } }, _sum: { amount: true } }),
    ]);
  }

  file(id: string) {
    return this.db.file.findUnique({ where: { id }, select: { id: true, name: true, mime: true } });
  }
}

/** By contract code, client (the deal's company) or unit code (M-11 5.2). */
function search(q: string | undefined): Prisma.ContractWhereInput {
  if (!q) return {};
  const has = { contains: q, mode: "insensitive" } as const;
  return { OR: [{ code: has }, { deal: { company: has } }, { deal: { code: has } }, { deal: { unit: { code: has } } }] };
}
