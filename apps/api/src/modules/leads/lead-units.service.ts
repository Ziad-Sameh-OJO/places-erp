import { BadRequestException, ForbiddenException, Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import type { PrismaClient } from "@places/db";
import type { JourneyEntry, ListOfOptionsInput, ShortlistInput, UnitJourney } from "@places/contracts";
import { type JourneyStage, unitJourney } from "@places/domain";
import { PRISMA } from "../../core/database/database.module";
import { AuditService } from "../../core/audit/audit.service";
import { FilesService } from "../../core/files/files.service";
import type { CurrentUser } from "../../core/auth/current-user.decorator";
import { InventoryService } from "../inventory/inventory.service";
import { UnitDocumentsService } from "../inventory/unit-documents.service";
import { leadScope } from "./lead-scope";
import { LeadsRepository } from "./leads.repository";
import { LeadUnitsRepository } from "./lead-units.repository";

const NO_LEAD = "الليد ده مش موجود أو مبقاش معاك";
/** client 10/12: the List of options file sent to the client is kept on its List step, to open it again later */
const LIST_FILE = "LeadUnitStep";

/**
 * 14.8 – 14.11 (T-28) · the lead's units log: List of options → Visits → Short list → Meeting, each step dated with
 * its units; a List of options made from the inventory for one of the salesperson's leads, and the Short list picked
 * by hand, are recorded here (Activity line, audit, the same transaction).
 */
@Injectable()
export class LeadUnitsService {
  constructor(
    @Inject(PRISMA) private readonly db: PrismaClient,
    private readonly repo: LeadUnitsRepository,
    private readonly leads: LeadsRepository,
    private readonly inventory: InventoryService,
    private readonly docs: UnitDocumentsService,
    private readonly audit: AuditService,
    private readonly files: FilesService,
  ) {}
  private readonly log = new Logger(LeadUnitsService.name);

  /** 14.8 · the log, stage by stage. A lead outside the caller's scope is a 404. */
  async journey(me: CurrentUser, id: string): Promise<UnitJourney> {
    if (!(await this.leads.findInScope(leadScope(me) as never, id))) throw new NotFoundException(NO_LEAD);
    const [steps, visits] = await Promise.all([this.repo.steps(id), this.repo.visits(id)]);
    const ids = [...new Set([...steps.flatMap((s) => s.unitIds), ...visits.flatMap((v) => v.units.map((u) => u.unitId))])];
    const byUser = [...new Set([...steps, ...visits].map((s) => s.byUserId))];
    const [units, people, kept] = await Promise.all([
      this.inventory.journeyUnits(ids), this.leads.userNames(byUser), this.files.ofMany(LIST_FILE, steps.filter((s) => s.kind === "list").map((s) => s.id)),
    ]);
    const fileOf = new Map(kept.map((f) => [f.entityId, { id: f.id, name: f.name }]));
    const hidden = me.fields.hidden("inventory"), noProject = hidden.has("project"), noSpace = hidden.has("space"); // M-09
    const unit = new Map(units.map((u) => [u.id, { id: u.id, code: u.code, project: noProject ? "" : u.project, space: noSpace ? 0 : u.space }]));
    const name = new Map(people.map((p) => [p.userId, p.name]));
    const of = (unitIds: string[]) => unitIds.flatMap((u) => unit.get(u) ?? []);
    const entries: JourneyEntry[] = [
      ...steps.map((s) => ({ id: s.id, stage: s.kind as JourneyStage, at: s.at.toISOString(), by: name.get(s.byUserId) ?? null, units: of(s.unitIds), extra: null, outcome: null, file: fileOf.get(s.id) ?? null })),
      ...visits.map((v) => ({ id: v.id, stage: (v.kind === "meeting" ? "meeting" : "visit") as JourneyStage, at: v.at.toISOString(), by: name.get(v.byUserId) ?? null,
        units: of(v.units.map((u) => u.unitId)), extra: v.extra, outcome: v.outcome === "done" ? "done" as const : v.outcome === "not_done" ? "not_done" as const : null, file: null })),
    ];
    return { stages: unitJourney(entries) };
  }

  /** client 10/12 · a List of options sent before, opened again: for whoever sees the lead (the same as its log). */
  async listFile(me: CurrentUser, id: string, stepId: string) {
    if (!(await this.leads.findInScope(leadScope(me) as never, id))) throw new NotFoundException(NO_LEAD);
    const step = await this.repo.step(stepId);
    if (step?.leadId !== id || step.kind !== "list") throw new NotFoundException("الـ List دي مش موجودة");
    const [file] = await this.files.ofMany(LIST_FILE, [stepId]);
    if (!file) throw new NotFoundException("الملف بتاع الـ List دي مش محفوظ");
    return this.files.downloadUrl(file.id);
  }

  /** 14.11 · «احفظ كترشيح»: the units picked by hand from the inventory, kept on the lead as its Short list. */
  async shortlist(me: CurrentUser, id: string, input: ShortlistInput): Promise<UnitJourney> {
    const open = await this.inventory.openForVisit(input.unitIds);
    if (input.unitIds.some((u) => !open.has(u))) throw new BadRequestException("فيه وحدة مش متاحة · اختار من القايمة");
    const named = await this.inventory.labels(input.unitIds); // client 10/12: project · space, not codes
    await this.db.$transaction(async (tx) => {
      if (!(await this.leads.findInScope(leadScope(me) as never, id, tx))) throw new NotFoundException(NO_LEAD);
      const step = await this.repo.addStep(tx, id, "shortlist", input.unitIds, me.id);
      const activity = await this.leads.addActivity(tx, id, "comment", `Short list: ${input.unitIds.map((u) => named.get(u)).join("، ")}`, me.id);
      await this.leads.markActed(tx, id, activity.at, me.employeeId);
      await this.leads.addSuggestedUnits(tx, id, input.unitIds, me.id);
      await this.audit.record({ module: "leads", entity: "LeadUnitStep", entityId: step.id, action: "shortlist", userId: me.id, after: { leadId: id, unitIds: input.unitIds } }, tx);
    });
    return this.journey(me, id);
  }

  /**
   * 14.9 · the inventory's List of options for one of the salesperson's leads: the file as usual (the lead's name on
   * the cover unless another is typed), then «اتبعتله List فيها …» in its Activity and a List step in its log. The file
   * is made first, so a failed render records nothing.
   */
  async listOfOptions(me: CurrentUser, id: string, input: ListOfOptionsInput): Promise<{ name: string; mime: string; body: Buffer }> {
    if (!me.grants.can("inventory", "view")) throw new ForbiddenException("مش مسموحلك تشوف الانفنتوري");
    const lead = await this.leads.findInScope(leadScope(me) as never, id);
    if (!lead) throw new NotFoundException(NO_LEAD);
    const doc = await this.docs.renderList(me, { ...input, client: input.client ?? lead.name });
    const codes = await this.inventory.labels(input.unitIds); // client 10/12: project · space, not codes
    const stepId = await this.db.$transaction(async (tx) => {
      if (!(await this.leads.findInScope(leadScope(me) as never, id, tx))) throw new NotFoundException(NO_LEAD);
      const step = await this.repo.addStep(tx, id, "list", input.unitIds, me.id);
      const text = `اتبعتله List of options فيها: ${input.unitIds.map((u) => codes.get(u)).join("، ")} · ${cairoDay(step.at)}`;
      const activity = await this.leads.addActivity(tx, id, "comment", text, me.id);
      await this.leads.markActed(tx, id, activity.at, me.employeeId);
      await this.leads.addSuggestedUnits(tx, id, input.unitIds, me.id);
      await this.audit.record({ module: "leads", entity: "LeadUnitStep", entityId: step.id, action: "list", userId: me.id, after: { leadId: id, unitIds: input.unitIds, text } }, tx);
      return step.id;
    });
    // client 10/12: the very file sent, kept on its step («اللستات اللي اتنزلت»). Storage down doesn't lose the download:
    // the list is recorded either way, only its file can't be opened again.
    await this.files.store(me, { ...doc, entity: LIST_FILE, entityId: stepId }).catch((e: Error) => this.log.warn(`list ${stepId}: file not kept (${e.message})`));
    return doc;
  }
}

const cairoDay = (d: Date) => d.toLocaleDateString("ar-EG-u-nu-latn", { timeZone: "Africa/Cairo", dateStyle: "medium" });
