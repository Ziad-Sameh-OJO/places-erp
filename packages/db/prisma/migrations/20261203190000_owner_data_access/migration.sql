-- M-03 · client 29/11: who Manar opened the owners' data to
-- CreateTable
CREATE TABLE "access"."OwnerDataAccess" (
    "userId" TEXT NOT NULL,
    "grantedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OwnerDataAccess_pkey" PRIMARY KEY ("userId")
);

-- AddForeignKey
ALTER TABLE "access"."OwnerDataAccess" ADD CONSTRAINT "OwnerDataAccess_userId_fkey" FOREIGN KEY ("userId") REFERENCES "access"."User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
