-- finance, client 2/12: what each Seats date column means (for the Places dashboard and the alerts), and the alerts sent.
ALTER TABLE "ops"."SheetColumn" ADD COLUMN "dueKind" TEXT,
ADD COLUMN "amountColumnId" TEXT,
ADD COLUMN "repeat" TEXT,
ADD COLUMN "alertDays" INTEGER;

CREATE TABLE "ops"."SheetDueAlert" (
    "id" TEXT NOT NULL,
    "rowId" TEXT NOT NULL,
    "columnId" TEXT NOT NULL,
    "dueOn" DATE NOT NULL,
    "stage" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SheetDueAlert_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SheetDueAlert_rowId_columnId_dueOn_stage_key" ON "ops"."SheetDueAlert"("rowId", "columnId", "dueOn", "stage");
