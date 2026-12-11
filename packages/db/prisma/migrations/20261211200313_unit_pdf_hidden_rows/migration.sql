-- AlterTable
ALTER TABLE "inventory"."Unit" ADD COLUMN     "pdfHidden" TEXT[] DEFAULT ARRAY[]::TEXT[];
