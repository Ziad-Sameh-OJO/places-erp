-- AlterTable
ALTER TABLE "inventory"."Unit" ADD COLUMN     "outsideAgentId" TEXT;

-- CreateTable
CREATE TABLE "inventory"."InventoryAgent" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "InventoryAgent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "InventoryAgent_archivedAt_idx" ON "inventory"."InventoryAgent"("archivedAt");

-- AddForeignKey
ALTER TABLE "inventory"."Unit" ADD CONSTRAINT "Unit_outsideAgentId_fkey" FOREIGN KEY ("outsideAgentId") REFERENCES "inventory"."InventoryAgent"("id") ON DELETE SET NULL ON UPDATE CASCADE;
