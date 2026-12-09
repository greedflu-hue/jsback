-- DropIndex
DROP INDEX "affiliate_live_sessions_brand_id_creator_id_platform_starte_key";

-- CreateIndex
CREATE UNIQUE INDEX "affiliate_live_sessions_brand_id_creator_id_platform_starte_key" ON "affiliate_live_sessions"("brand_id", "creator_id", "platform", "started_at", "is_paid");
