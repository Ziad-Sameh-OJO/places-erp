-- Client 16/12 (Nancy): every tab, section and button of a page is a permission of its own. A role keeps a part
-- unless a rule closes it (no rule = open with its action), so nobody loses or gains anything by this migration.

-- CreateTable
CREATE TABLE "access"."RolePartRule" (
    "roleId" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "part" TEXT NOT NULL,

    CONSTRAINT "RolePartRule_pkey" PRIMARY KEY ("roleId","module","part")
);

-- CreateTable
CREATE TABLE "access"."PartOverride" (
    "userId" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "part" TEXT NOT NULL,
    "open" BOOLEAN NOT NULL,

    CONSTRAINT "PartOverride_pkey" PRIMARY KEY ("userId","module","part")
);

-- AddForeignKey
ALTER TABLE "access"."RolePartRule" ADD CONSTRAINT "RolePartRule_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "access"."Role"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access"."PartOverride" ADD CONSTRAINT "PartOverride_userId_fkey" FOREIGN KEY ("userId") REFERENCES "access"."User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
