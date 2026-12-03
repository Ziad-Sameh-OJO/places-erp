-- «القيود الأوتوماتيك» (client 2/12): the accountant's «اتراجع» mark on an automatic entry
ALTER TABLE "finance"."JournalEntry" ADD COLUMN "reviewedById" TEXT,
ADD COLUMN "reviewedAt" TIMESTAMP(3);
