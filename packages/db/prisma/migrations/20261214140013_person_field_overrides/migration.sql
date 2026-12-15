-- CreateTable
CREATE TABLE "access"."FieldOverride" (
    "userId" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "mode" TEXT NOT NULL,

    CONSTRAINT "FieldOverride_pkey" PRIMARY KEY ("userId","module","field")
);

-- AddForeignKey
ALTER TABLE "access"."FieldOverride" ADD CONSTRAINT "FieldOverride_userId_fkey" FOREIGN KEY ("userId") REFERENCES "access"."User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
