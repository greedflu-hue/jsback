CREATE TYPE "kalodata_sync_status" AS ENUM ('ok', 'error');

CREATE TABLE "kalodata_tracked_creators" (
    "id" UUID NOT NULL,
    "creator_id" TEXT NOT NULL,
    "region" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "date_range" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "last_synced_at" TIMESTAMPTZ(6) NOT NULL,
    "sync_status" "kalodata_sync_status" NOT NULL DEFAULT 'ok',

    CONSTRAINT "kalodata_tracked_creators_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "kalodata_tracked_creators_creator_id_key"
    ON "kalodata_tracked_creators"("creator_id");
