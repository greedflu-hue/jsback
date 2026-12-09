-- AlterTable
ALTER TABLE "official_live_sessions" ADD COLUMN "tap_through_rate_preview" DECIMAL(65,30);

-- The importer used to store the "(via LIVE preview)" column in tap_through_rate;
-- move those values so each column holds what its name says.
UPDATE "official_live_sessions" SET "tap_through_rate_preview" = "tap_through_rate", "tap_through_rate" = NULL;
