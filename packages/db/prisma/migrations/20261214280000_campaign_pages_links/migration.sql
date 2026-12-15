-- client 14/12: a campaign runs on several pages and has a link for each ad («+»); the one page / link becomes a list of one
ALTER TABLE "marketing"."Campaign" ADD COLUMN "pages" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "marketing"."Campaign" ADD COLUMN "adUrls" TEXT[] DEFAULT ARRAY[]::TEXT[];
UPDATE "marketing"."Campaign" SET "pages" = ARRAY["page"] WHERE "page" IS NOT NULL AND "page" <> '';
UPDATE "marketing"."Campaign" SET "adUrls" = ARRAY["adUrl"] WHERE "adUrl" IS NOT NULL AND "adUrl" <> '';
ALTER TABLE "marketing"."Campaign" DROP COLUMN "page";
ALTER TABLE "marketing"."Campaign" DROP COLUMN "adUrl";
ALTER TABLE "marketing"."Campaign" ALTER COLUMN "pages" DROP DEFAULT;
ALTER TABLE "marketing"."Campaign" ALTER COLUMN "adUrls" DROP DEFAULT;
