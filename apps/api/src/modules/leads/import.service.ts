import { ForbiddenException, Inject, Injectable } from "@nestjs/common";
import { keepsCompaniesSheet, listedCategory, nameKey } from "@places/domain";
import type { Prisma, PrismaClient } from "@places/db";
import type { CompanyImportRow, LeadImportRow } from "@places/contracts";
import { PRISMA } from "../../core/database/database.module";
import { AuditService } from "../../core/audit/audit.service";
import type { CurrentUser } from "../../core/auth/current-user.decorator";
import { needPart } from "../../core/authz/parts";
import { IMPORT_TX, type ImportReport, type ParsedSheet } from "../../core/http/import";
import { ClientsService } from "../clients/clients.service";
import { LeadsRepository } from "./leads.repository";
import { CompaniesService } from "./companies.service";

/**
 * 13.1 · the old leads and the company archive from their templates, each in one transaction. Duplicates (a lead with
 * one of the mobiles, M-01's rule · a company with the same name spelled either way OR the same number, client 29/11) are
 * skipped, not merged.
 * `save` false = the preview's counts, nothing written.
 */
@Injectable()
export class LeadImportService {
  constructor(
    @Inject(PRISMA) private readonly db: PrismaClient,
    private readonly repo: LeadsRepository,
    private readonly audit: AuditService,
    private readonly clients: ClientsService,
    private readonly sheet: CompaniesService,
  ) {}

  /** Old leads come in Fresh and unassigned (Operations hands them out), not through today's rotation or its notifications. */
  leads(me: CurrentUser, sheet: ParsedSheet<LeadImportRow>, save: boolean) {
    const seen = new Set<string>();
    const fixed = me.fields.fixed("leads"); // M-09: a column the person may not set comes in empty
    return this.each(sheet, save, async (tx, typed) => {
      const r = { ...typed, ...(fixed.has("space") ? { space: undefined } : {}), ...(fixed.has("budget") ? { budget: undefined } : {}),
        ...(fixed.has("note") ? { note: undefined } : {}), ...(fixed.has("company") ? { company: undefined } : {}) };
      // a «Safwat Deals» row may have no mobile (client 2/12): nothing to repeat. A lead in the Trash doesn't count,
      // as for a lead entered by hand (findByPhone): its number may come in again, and «رجّع» then refuses it (Q7)
      if (r.phones.some((p) => seen.has(p)) || (r.phones.length && await this.repo.findByPhone(r.phones, undefined, tx))) return false;
      r.phones.forEach((p) => seen.add(p));
      if (!save) return true;
      const [{ n }] = (await this.repo.nextCode(tx)) as [{ n: bigint }];
      const company = r.company ? await this.sheet.byName(tx, r.company) : null;
      const at = r.arrivedAt ? new Date(`${r.arrivedAt}T00:00:00Z`) : undefined;
      const lead = await tx.lead.create({
        data: {
          code: `L-${n}`, name: r.name, phones: r.phones, email: r.email ?? null, area: r.area, type: r.type, space: r.space ?? null, budget: r.budget ?? null,
          channel: r.channel, note: r.note ?? null, companyId: company?.id ?? null, createdById: me.id,
          clientId: await this.clients.fileOf(tx, r.phones), // M-10 2.3: a returning client's lead joins their file
          ...(at ? { arrivedAt: at, createdAt: at } : {}),
        },
      });
      await this.audit.record({ module: "leads", entity: "Lead", entityId: lead.id, action: "import", userId: me.id, after: lead }, tx);
      // client 15/12: a company the sheet doesn't have yet goes into it with the lead, as on a lead entered by hand
      // (it used to be dropped). The next row with the same name finds it through byName on the same transaction.
      if (r.company && !company) {
        const { companyId } = await this.sheet.fromLead(tx, me, { id: lead.id, code: lead.code }, r.company, undefined);
        await tx.lead.update({ where: { id: lead.id }, data: { companyId } });
      }
      return true;
    }); // no routing lock here: a big sheet saves for up to 2 minutes, and new leads (and the SLA pulls) would wait on it all that time
  }

  async companies(me: CurrentUser, sheet: ParsedSheet<CompanyImportRow>, save: boolean) {
    // the sheet is Telesales' to add to (M-01 2.1), by hand or from the archive: «leads: import» alone (Operations) isn't enough
    if (!keepsCompaniesSheet(me.roles)) throw new ForbiddenException("شيت الشركات بيضيف فيه ويعدّله Telesales والـ Office Manager بس");
    // client 16/12 (Nancy): «رفع شيت شركات» is a part of the sheet's page (read only from there)
    needPart(me, "leads", "companiesImport");
    // a category off the settings list would sit outside every category tab: the row is an error to fix, not a hidden company
    const list = await this.sheet.categories();
    const rows: typeof sheet.rows = [], errors = [...sheet.errors];
    for (const row of sheet.rows) {
      const category = listedCategory(row.data.category, list);
      if (category) rows.push({ ...row, data: { ...row.data, category } });
      else errors.push({ line: row.line, column: "الكاتيجوري", message: `«${row.data.category}» مش في قايمة الكاتيجوريز (الإعدادات)` });
    }
    // the file's own repeats too: the preview writes nothing for findSame to see
    const names = new Set<string>(), numbers = new Set<string>();
    return this.each({ ...sheet, rows, errors }, save, async (tx, r) => {
      const number = r.number || null, key = nameKey(r.name);
      if ((key && names.has(key)) || (number && numbers.has(number)) || (await this.sheet.findSame(r.name, number, tx))) return false;
      if (key) names.add(key);
      if (number) numbers.add(number);
      if (!save) return true;
      const day = (d?: string) => (d ? new Date(`${d}T00:00:00Z`) : null);
      const c = await tx.company.create({
        data: {
          name: r.name, category: r.category, number, contactName: r.contactName ?? null, contactTitle: r.contactTitle ?? null, email: r.email ?? null,
          currentLocation: r.currentLocation ?? null, currentSpace: r.currentSpace ?? null, contractStart: day(r.contractStart), contractEnd: day(r.contractEnd),
          averageRent: r.averageRent ?? null, annualEscalation: r.annualEscalation ?? null, feedback: r.feedback ?? null,
        },
      });
      await this.audit.record({ module: "leads", entity: "Company", entityId: c.id, action: "import", userId: me.id, after: c }, tx);
      return true;
    });
  }

  /** `add` says whether the row is new (and saves it when saving). */
  private async each<T>(sheet: ParsedSheet<T>, save: boolean, add: (tx: Prisma.TransactionClient, row: T) => Promise<boolean>): Promise<ImportReport> {
    let added = 0, duplicates = 0;
    const run = async (tx: Prisma.TransactionClient) => { for (const { data } of sheet.rows) if (await add(tx, data)) added++; else duplicates++; };
    if (save) await this.db.$transaction(run, IMPORT_TX);
    else await run(this.db);
    return { added, duplicates, errors: sheet.errors };
  }
}
