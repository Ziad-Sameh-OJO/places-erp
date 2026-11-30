-- client 29/11 · «خزنة الدولار»: the company's dollar movements (the year close needs no table: it is a journal entry)
CREATE TABLE "finance"."UsdMove" (
    "id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "direction" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "note" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UsdMove_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "UsdMove_date_idx" ON "finance"."UsdMove"("date");
