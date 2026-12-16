import { Controller, Get, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import { TcrFilters, type TcrReportRow } from "@places/contracts";
import { localDate } from "@places/domain";
import { ZodPipe } from "../../core/http/zod.pipe";
import { type ExcelColumn, sendXlsx } from "../../core/http/excel";
import { Part, Requires } from "../../core/authz/requires.decorator";
import { Me, type CurrentUser } from "../../core/auth/current-user.decorator";
import { blankHidden } from "../finance/hidden-fields";
import { TcrReportService } from "./tcr-report.service";

const STATE = { paid: "اتصرفت", none: "لسه", partial: "جزء" } as const;

/** HTTP only (client 2/12): «الـ TCRs» under finance; a hidden finance «المبلغ» blanks its money (M-09). */
@Controller("finance/tcrs")
export class TcrReportController {
  constructor(private readonly tcrs: TcrReportService) {}

  @Get()
  @Requires("finance", "view")
  @Part("finance", "tabTcrs") // client 16/12 (Nancy): the tab can be closed on its own
  async report(@Me() me: CurrentUser, @Query(new ZodPipe(TcrFilters)) f: TcrFilters) {
    return blankHidden(await this.tcrs.report(f), me.fields.hidden("finance"));
  }

  @Get("export")
  @Requires("finance", "export")
  @Part("finance", "btnExport")
  async export(@Me() me: CurrentUser, @Query(new ZodPipe(TcrFilters)) f: TcrFilters, @Res() res: Response) {
    const hidden = me.fields.hidden("finance");
    const n = (s: string) => Number(s);
    const cols: Array<ExcelColumn<TcrReportRow> & { field?: string }> = [
      { header: "TCR", value: (r) => r.code, width: 10 },
      { header: "التاريخ", value: (r) => r.date },
      { header: "الصفقة", value: (r) => r.deal, width: 12 },
      { header: "الشركة", value: (r) => r.company, width: 26 },
      { header: "الوحدة", value: (r) => r.unit, width: 14 },
      { header: "السيلز", value: (r) => r.people.map((p) => p.name).join(" · "), width: 26 },
      { header: "التحصيل", field: "amount", value: (r) => n(r.amount) },
      { header: "نصيبه من الصافي", field: "share", value: (r) => n(r.share) },
      { header: "نسبته %", field: "pct", value: (r) => r.pct ?? "" },
      { header: "العمولة", field: "commission", value: (r) => n(r.commission) },
      { header: "مضى", value: (r) => r.people.filter((p) => p.signedAt).map((p) => `${p.name} ${localDate(new Date(p.signedAt!))}`).join(" · "), width: 26 },
      { header: "مستني توقيع", value: (r) => r.people.filter((p) => !p.signedAt).map((p) => p.name).join(" · "), width: 22 },
      { header: "اتصرف", field: "paid", value: (r) => n(r.paid) },
      { header: "الباقي", field: "remaining", value: (r) => n(r.remaining) },
      { header: "صرف العمولة", field: "paid", value: (r) => STATE[r.state] },
    ];
    await sendXlsx<TcrReportRow>(res, "الـ TCRs.xlsx", cols.filter((c) => !c.field || !hidden.has(c.field)), await this.tcrs.exportRows(f), "الـ TCRs");
  }
}
