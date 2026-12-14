-- client 14/12 «ملفات الشركة»: the company's files and who sees each
CREATE TABLE "ops"."CompanyFile" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,
    "everyone" BOOLEAN NOT NULL DEFAULT false,
    "roles" TEXT[],
    "userIds" TEXT[],
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "archivedAt" TIMESTAMP(3),
    CONSTRAINT "CompanyFile_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CompanyFile_fileId_key" ON "ops"."CompanyFile"("fileId");
CREATE INDEX "CompanyFile_archivedAt_createdAt_idx" ON "ops"."CompanyFile"("archivedAt", "createdAt");
