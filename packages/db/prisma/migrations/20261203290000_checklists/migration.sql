-- CreateTable
CREATE TABLE "system"."Checklist" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "repeat" TEXT NOT NULL DEFAULT 'day',
    "position" INTEGER NOT NULL DEFAULT 0,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Checklist_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "system"."ChecklistItem" (
    "id" TEXT NOT NULL,
    "checklistId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'tick',
    "target" INTEGER,
    "time" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChecklistItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "system"."ChecklistEntry" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "periodKey" TEXT NOT NULL,
    "done" BOOLEAN NOT NULL DEFAULT false,
    "count" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChecklistEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Checklist_userId_archivedAt_idx" ON "system"."Checklist"("userId", "archivedAt");

-- CreateIndex
CREATE INDEX "ChecklistItem_checklistId_idx" ON "system"."ChecklistItem"("checklistId");

-- CreateIndex
CREATE UNIQUE INDEX "ChecklistEntry_itemId_periodKey_key" ON "system"."ChecklistEntry"("itemId", "periodKey");

-- AddForeignKey
ALTER TABLE "system"."ChecklistItem" ADD CONSTRAINT "ChecklistItem_checklistId_fkey" FOREIGN KEY ("checklistId") REFERENCES "system"."Checklist"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "system"."ChecklistEntry" ADD CONSTRAINT "ChecklistEntry_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "system"."ChecklistItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

