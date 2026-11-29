-- Client 29/11 (M-03): a rented Rent unit's «مؤجرة لحد» and the alarm before it falls free.
ALTER TABLE "inventory"."Unit" ADD COLUMN "rentedUntil" DATE,
ADD COLUMN "rentAlertOn" DATE,
ADD COLUMN "rentAlertSentAt" TIMESTAMP(3);
