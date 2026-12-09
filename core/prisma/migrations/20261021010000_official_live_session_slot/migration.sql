-- AlterTable
ALTER TABLE "official_live_sessions" ADD COLUMN "slot" INTEGER NOT NULL DEFAULT 0;

-- Two sessions can start at the same time on one platform; slot tells them apart.
DROP INDEX "official_live_sessions_brand_id_platform_started_at_key";
CREATE UNIQUE INDEX "official_live_sessions_brand_id_platform_started_at_slot_key" ON "official_live_sessions"("brand_id", "platform", "started_at", "slot");
