
-- CreateTable
CREATE TABLE "sales"."TlCut" (
    "id" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "tlId" TEXT NOT NULL,
    "base" DECIMAL(14,2) NOT NULL,
    "pct" DECIMAL(5,2) NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TlCut_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TlCut_tlId_idx" ON "sales"."TlCut"("tlId");

-- CreateIndex
CREATE UNIQUE INDEX "TlCut_paymentId_tlId_key" ON "sales"."TlCut"("paymentId", "tlId");

-- AddForeignKey
ALTER TABLE "sales"."TlCut" ADD CONSTRAINT "TlCut_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "sales"."Payment"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- The collections recorded before, with a % picked by hand: each TL's part of the NET by their people's TCR shares,
-- at the % that was picked, so the year-end settlement counts what those TLs already got.
INSERT INTO "sales"."TlCut" ("id", "paymentId", "tlId", "base", "pct", "amount")
SELECT md5(p."id" || e."teamLeaderId"), p."id", e."teamLeaderId",
       round(p."net" * sum(t."share") / tot.s, 2), p."tlPct", round(p."net" * sum(t."share") / tot.s * p."tlPct" / 100, 2)
FROM "sales"."Payment" p
JOIN "sales"."Tcr" t ON t."paymentId" = p."id"
JOIN "hr"."Employee" e ON e."id" = t."employeeId" AND e."teamLeaderId" IS NOT NULL
JOIN (SELECT t2."paymentId", sum(t2."share") AS s FROM "sales"."Tcr" t2 JOIN "hr"."Employee" e2 ON e2."id" = t2."employeeId" AND e2."teamLeaderId" IS NOT NULL
      GROUP BY t2."paymentId") tot ON tot."paymentId" = p."id" AND tot.s > 0
WHERE p."tl" > 0 AND p."net" IS NOT NULL
GROUP BY p."id", e."teamLeaderId", tot.s, p."net", p."tlPct"
ON CONFLICT DO NOTHING;
