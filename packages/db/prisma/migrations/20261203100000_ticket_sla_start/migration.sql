-- client 29/11 (M-06): a ticket moved to another department starts its SLA over there
ALTER TABLE "ops"."Ticket" ADD COLUMN "slaStartAt" TIMESTAMP(3),
ADD COLUMN "deptReplyAt" TIMESTAMP(3);
