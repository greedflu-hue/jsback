-- CreateEnum
CREATE TYPE "audit_action" AS ENUM ('insert', 'update', 'delete');

-- CreateEnum
CREATE TYPE "platform_code" AS ENUM ('shopee', 'lazada', 'tiktok', 'offline', 'meta', 'unknown');

-- CreateEnum
CREATE TYPE "content_type" AS ENUM ('video', 'post');

-- CreateEnum
CREATE TYPE "content_platform_code" AS ENUM ('ig_facebook', 'tiktok_reels', 'x', 'thread');

-- CreateEnum
CREATE TYPE "kol_entry_type" AS ENUM ('paid', 'barter', 'affiliate_creator');

-- CreateEnum
CREATE TYPE "shipment_status" AS ENUM ('booked', 'shipped');

-- CreateEnum
CREATE TYPE "shipped_by" AS ENUM ('us', 'mycloud');

-- CreateEnum
CREATE TYPE "live_status" AS ENUM ('scheduled', 'completed', 'cancelled');

-- CreateEnum
CREATE TYPE "notification_channel" AS ENUM ('in_app', 'email');

-- CreateEnum
CREATE TYPE "delivery_status" AS ENUM ('pending', 'sent', 'failed');

-- CreateEnum
CREATE TYPE "sales_category" AS ENUM ('basket', 'official_live', 'affiliate_live', 'ads');

-- CreateEnum
CREATE TYPE "ad_channel_code" AS ENUM ('meta_cpas', 'meta_awareness', 'shopee_total', 'shopee_cpc', 'shopee_search_brand', 'shopee_live', 'lazada_ads', 'tiktok_total', 'tiktok_awareness', 'tiktok_gmv_max', 'tiktok_live_gmv_max');

-- CreateTable
CREATE TABLE "audit_log" (
    "id" BIGSERIAL NOT NULL,
    "table_name" TEXT NOT NULL,
    "record_id" TEXT NOT NULL,
    "action" "audit_action" NOT NULL,
    "field_name" TEXT,
    "old_value" TEXT,
    "new_value" TEXT,
    "changed_by" UUID NOT NULL,
    "changed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "brands" (
    "id" SERIAL NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "launch_date" DATE,
    "is_archived" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6),
    "aliases" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "sheet_map" JSONB,

    CONSTRAINT "brands_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "brand_platforms" (
    "brand_id" INTEGER NOT NULL,
    "platform" "platform_code" NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "brand_platforms_pkey" PRIMARY KEY ("brand_id","platform")
);

-- CreateTable
CREATE TABLE "content_posts" (
    "id" BIGSERIAL NOT NULL,
    "brand_id" INTEGER NOT NULL,
    "post_date" DATE NOT NULL,
    "campaign" TEXT,
    "content_name" TEXT,
    "content_type" "content_type",
    "content_pillar" TEXT,
    "format" TEXT,
    "platform" "content_platform_code",
    "post_link" TEXT,
    "source_file" TEXT,
    "source_row" INTEGER,
    "status" TEXT,
    "remarks" TEXT,
    "has_ads" BOOLEAN NOT NULL DEFAULT false,
    "views" BIGINT,
    "likes" INTEGER,
    "comments" INTEGER,
    "saves" INTEGER,
    "shares" INTEGER,
    "views_30d" BIGINT,
    "likes_30d" INTEGER,
    "comments_30d" INTEGER,
    "saves_30d" INTEGER,
    "shares_30d" INTEGER,
    "results_30d_at" TIMESTAMPTZ(6),
    "entered_by" UUID,
    "created_at" TIMESTAMPTZ(6),
    "updated_by" UUID,
    "updated_at" TIMESTAMPTZ(6),
    "is_deleted" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "content_posts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "creators" (
    "id" SERIAL NOT NULL,
    "account_name" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "follower_count" INTEGER,
    "note" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6),

    CONSTRAINT "creators_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "creator_brand_campaigns" (
    "id" BIGSERIAL NOT NULL,
    "creator_id" INTEGER NOT NULL,
    "brand_id" INTEGER NOT NULL,
    "pic_user_id" UUID,
    "pic_name" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "linked_at" TIMESTAMPTZ(6),

    CONSTRAINT "creator_brand_campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kol_performance_entries" (
    "id" BIGSERIAL NOT NULL,
    "campaign_id" BIGINT NOT NULL,
    "period_month" DATE,
    "entry_type" "kol_entry_type" NOT NULL,
    "source_file" TEXT,
    "source_row" INTEGER,
    "round_status" TEXT,
    "rate_card" DECIMAL(65,30),
    "period_post" DATE,
    "period_code" TEXT,
    "commission_pct" DECIMAL(65,30),
    "commission_amount" DECIMAL(65,30),
    "ads_cost" DECIMAL(65,30),
    "post_link" TEXT,
    "has_ads" BOOLEAN NOT NULL DEFAULT false,
    "gencode" TEXT,
    "impressions" BIGINT,
    "reach" BIGINT,
    "likes" INTEGER,
    "comments" INTEGER,
    "shares" INTEGER,
    "saves" INTEGER,
    "product_write_off_cost" DECIMAL(65,30),
    "gmv" DECIMAL(65,30),
    "best_selling_sku" TEXT,
    "best_selling_sku_revenue" DECIMAL(65,30),
    "entered_by" UUID,
    "created_at" TIMESTAMPTZ(6),
    "updated_by" UUID,
    "updated_at" TIMESTAMPTZ(6),
    "is_deleted" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "kol_performance_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kol_product_shipments" (
    "id" BIGSERIAL NOT NULL,
    "campaign_id" BIGINT NOT NULL,
    "performance_id" BIGINT,
    "sku" TEXT,
    "product_name" TEXT,
    "qty" INTEGER,
    "product_cost" DECIMAL(65,30),
    "ship_status" "shipment_status" NOT NULL,
    "ship_by" "shipped_by",
    "tracking_no" TEXT,
    "recipient_name" TEXT,
    "recipient_phone" TEXT,
    "address" TEXT,
    "brief_link" TEXT,
    "shipped_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6),
    "is_deleted" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "kol_product_shipments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audience_insights" (
    "id" BIGSERIAL NOT NULL,
    "brand_id" INTEGER NOT NULL,
    "period_month" DATE NOT NULL,
    "gender_breakdown" JSONB,
    "age_breakdown" JSONB,
    "geo_breakdown" JSONB,
    "entered_by" UUID,
    "created_at" TIMESTAMPTZ(6),
    "updated_by" UUID,
    "updated_at" TIMESTAMPTZ(6),

    CONSTRAINT "audience_insights_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "official_live_sessions" (
    "id" BIGSERIAL NOT NULL,
    "brand_id" INTEGER NOT NULL,
    "platform" "platform_code" NOT NULL,
    "campaign" TEXT,
    "entry_date" DATE NOT NULL,
    "started_at" TIMESTAMPTZ(6),
    "ended_at" TIMESTAMPTZ(6),
    "mc_name" TEXT,
    "mc_cost" DECIMAL(65,30),
    "status" "live_status" NOT NULL,
    "revenue" DECIMAL(65,30),
    "viewers" INTEGER,
    "avg_view_duration_sec" INTEGER,
    "comment_rate" DECIMAL(65,30),
    "tap_through_rate" DECIMAL(65,30),
    "order_rate" DECIMAL(65,30),
    "remarks" TEXT,
    "entered_by" UUID,
    "created_at" TIMESTAMPTZ(6),
    "updated_by" UUID,
    "updated_at" TIMESTAMPTZ(6),
    "is_deleted" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "official_live_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "affiliate_live_sessions" (
    "id" BIGSERIAL NOT NULL,
    "brand_id" INTEGER NOT NULL,
    "creator_id" INTEGER,
    "platform" "platform_code" NOT NULL,
    "campaign" TEXT,
    "entry_date" DATE NOT NULL,
    "started_at" TIMESTAMPTZ(6),
    "ended_at" TIMESTAMPTZ(6),
    "is_paid" BOOLEAN NOT NULL,
    "cost" DECIMAL(65,30),
    "status" "live_status" NOT NULL,
    "revenue" DECIMAL(65,30),
    "viewers" INTEGER,
    "avg_view_duration_sec" INTEGER,
    "comment_rate" DECIMAL(65,30),
    "tap_through_rate" DECIMAL(65,30),
    "order_rate" DECIMAL(65,30),
    "remarks" TEXT,
    "entered_by" UUID,
    "created_at" TIMESTAMPTZ(6),
    "updated_by" UUID,
    "updated_at" TIMESTAMPTZ(6),
    "is_deleted" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "affiliate_live_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" BIGSERIAL NOT NULL,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "related_table" TEXT,
    "related_id" TEXT,
    "dedupe_key" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_deliveries" (
    "id" BIGSERIAL NOT NULL,
    "notification_id" BIGINT NOT NULL,
    "user_id" UUID NOT NULL,
    "channel" "notification_channel" NOT NULL,
    "status" "delivery_status" NOT NULL DEFAULT 'pending',
    "sent_at" TIMESTAMPTZ(6),
    "read_at" TIMESTAMPTZ(6),
    "error_message" TEXT,

    CONSTRAINT "notification_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "promotion_campaigns" (
    "id" BIGSERIAL NOT NULL,
    "brand_id" INTEGER NOT NULL,
    "platform" "platform_code",
    "campaign_name" TEXT NOT NULL,
    "campaign_period" TEXT,
    "promo_date" DATE,
    "promo_date_end" DATE,
    "time_slot" TEXT,
    "promo_type" TEXT,
    "min_spend" DECIMAL(65,30),
    "discount_detail" TEXT,
    "max_cap" DECIMAL(65,30),
    "qty" INTEGER,
    "details" TEXT,
    "voucher_code" TEXT,
    "est_budget" DECIMAL(65,30),
    "total_gmv" DECIMAL(65,30),
    "total_used" DECIMAL(65,30),
    "total_discount_amt" DECIMAL(65,30),
    "total_orders" INTEGER,
    "is_deleted" BOOLEAN NOT NULL DEFAULT false,
    "entered_by" UUID,
    "created_at" TIMESTAMPTZ(6),
    "updated_by" UUID,
    "updated_at" TIMESTAMPTZ(6),

    CONSTRAINT "promotion_campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "monthly_targets" (
    "id" BIGSERIAL NOT NULL,
    "brand_id" INTEGER NOT NULL,
    "period_month" DATE NOT NULL,
    "revenue_target" DECIMAL(65,30) NOT NULL,
    "kol_count_target" INTEGER,
    "mkt_budget_planned" DECIMAL(65,30),
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6),
    "updated_by" UUID,
    "updated_at" TIMESTAMPTZ(6),

    CONSTRAINT "monthly_targets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "daily_sales_entries" (
    "id" BIGSERIAL NOT NULL,
    "brand_id" INTEGER NOT NULL,
    "entry_date" DATE NOT NULL,
    "platform" "platform_code" NOT NULL,
    "category" "sales_category" NOT NULL,
    "ad_channel" "ad_channel_code",
    "revenue" DECIMAL(65,30),
    "expense" DECIMAL(65,30),
    "impressions_views" BIGINT,
    "campaign_period" TEXT,
    "note" TEXT,
    "entered_by" UUID,
    "created_at" TIMESTAMPTZ(6),
    "updated_by" UUID,
    "updated_at" TIMESTAMPTZ(6),
    "is_deleted" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "daily_sales_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "email" TEXT NOT NULL,
    "full_name" TEXT NOT NULL,
    "role" VARCHAR(50) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6),

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "audit_log_table_name_record_id_changed_at_idx" ON "audit_log"("table_name", "record_id", "changed_at");

-- CreateIndex
CREATE INDEX "audit_log_changed_by_idx" ON "audit_log"("changed_by");

-- CreateIndex
CREATE UNIQUE INDEX "brands_code_key" ON "brands"("code");

-- CreateIndex
CREATE UNIQUE INDEX "creators_account_name_platform_key" ON "creators"("account_name", "platform");

-- CreateIndex
CREATE UNIQUE INDEX "creator_brand_campaigns_creator_id_brand_id_key" ON "creator_brand_campaigns"("creator_id", "brand_id");

-- CreateIndex
CREATE UNIQUE INDEX "kol_performance_entries_campaign_id_period_month_entry_type_key" ON "kol_performance_entries"("campaign_id", "period_month", "entry_type");

-- CreateIndex
CREATE UNIQUE INDEX "kol_product_shipments_performance_id_key" ON "kol_product_shipments"("performance_id");

-- CreateIndex
CREATE UNIQUE INDEX "audience_insights_brand_id_period_month_key" ON "audience_insights"("brand_id", "period_month");

-- CreateIndex
CREATE UNIQUE INDEX "official_live_sessions_brand_id_platform_started_at_key" ON "official_live_sessions"("brand_id", "platform", "started_at");

-- CreateIndex
CREATE UNIQUE INDEX "affiliate_live_sessions_brand_id_creator_id_platform_starte_key" ON "affiliate_live_sessions"("brand_id", "creator_id", "platform", "started_at");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_dedupe_key_key" ON "notifications"("dedupe_key");

-- CreateIndex
CREATE INDEX "notifications_related_table_related_id_idx" ON "notifications"("related_table", "related_id");

-- CreateIndex
CREATE INDEX "notification_deliveries_user_id_channel_read_at_idx" ON "notification_deliveries"("user_id", "channel", "read_at");

-- CreateIndex
CREATE INDEX "notification_deliveries_notification_id_idx" ON "notification_deliveries"("notification_id");

-- CreateIndex
CREATE UNIQUE INDEX "monthly_targets_brand_id_period_month_key" ON "monthly_targets"("brand_id", "period_month");

-- CreateIndex
CREATE UNIQUE INDEX "daily_sales_entries_brand_id_entry_date_platform_category_a_key" ON "daily_sales_entries"("brand_id", "entry_date", "platform", "category", "ad_channel");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- AddForeignKey
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_changed_by_fkey" FOREIGN KEY ("changed_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "brand_platforms" ADD CONSTRAINT "brand_platforms_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "brands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_posts" ADD CONSTRAINT "content_posts_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "brands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_posts" ADD CONSTRAINT "content_posts_entered_by_fkey" FOREIGN KEY ("entered_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_posts" ADD CONSTRAINT "content_posts_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "creator_brand_campaigns" ADD CONSTRAINT "creator_brand_campaigns_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "creator_brand_campaigns" ADD CONSTRAINT "creator_brand_campaigns_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "brands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "creator_brand_campaigns" ADD CONSTRAINT "creator_brand_campaigns_pic_user_id_fkey" FOREIGN KEY ("pic_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kol_performance_entries" ADD CONSTRAINT "kol_performance_entries_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "creator_brand_campaigns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kol_performance_entries" ADD CONSTRAINT "kol_performance_entries_entered_by_fkey" FOREIGN KEY ("entered_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kol_performance_entries" ADD CONSTRAINT "kol_performance_entries_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kol_product_shipments" ADD CONSTRAINT "kol_product_shipments_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "creator_brand_campaigns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kol_product_shipments" ADD CONSTRAINT "kol_product_shipments_performance_id_fkey" FOREIGN KEY ("performance_id") REFERENCES "kol_performance_entries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audience_insights" ADD CONSTRAINT "audience_insights_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "brands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audience_insights" ADD CONSTRAINT "audience_insights_entered_by_fkey" FOREIGN KEY ("entered_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audience_insights" ADD CONSTRAINT "audience_insights_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "official_live_sessions" ADD CONSTRAINT "official_live_sessions_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "brands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "official_live_sessions" ADD CONSTRAINT "official_live_sessions_entered_by_fkey" FOREIGN KEY ("entered_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "official_live_sessions" ADD CONSTRAINT "official_live_sessions_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "affiliate_live_sessions" ADD CONSTRAINT "affiliate_live_sessions_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "brands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "affiliate_live_sessions" ADD CONSTRAINT "affiliate_live_sessions_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "affiliate_live_sessions" ADD CONSTRAINT "affiliate_live_sessions_entered_by_fkey" FOREIGN KEY ("entered_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "affiliate_live_sessions" ADD CONSTRAINT "affiliate_live_sessions_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_notification_id_fkey" FOREIGN KEY ("notification_id") REFERENCES "notifications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_campaigns" ADD CONSTRAINT "promotion_campaigns_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "brands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_campaigns" ADD CONSTRAINT "promotion_campaigns_entered_by_fkey" FOREIGN KEY ("entered_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_campaigns" ADD CONSTRAINT "promotion_campaigns_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monthly_targets" ADD CONSTRAINT "monthly_targets_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "brands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monthly_targets" ADD CONSTRAINT "monthly_targets_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monthly_targets" ADD CONSTRAINT "monthly_targets_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_sales_entries" ADD CONSTRAINT "daily_sales_entries_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "brands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_sales_entries" ADD CONSTRAINT "daily_sales_entries_entered_by_fkey" FOREIGN KEY ("entered_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_sales_entries" ADD CONSTRAINT "daily_sales_entries_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
