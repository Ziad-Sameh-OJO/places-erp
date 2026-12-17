-- client 17/12: a «Referral» lead names who referred the client
ALTER TABLE "sales"."Lead" ADD COLUMN "referrerName" TEXT;
