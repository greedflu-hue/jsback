-- Clears everything the Excel importer writes, so you can re-test uploads
-- from a clean slate. Does NOT touch `brands` or `users` — those are
-- reference data, not import output.
--
-- Run with: psql "$DATABASE_URL" -f reset_import_data.sql
-- (or paste into DBeaver / any Postgres client pointed at the same DB —
-- see jsw-sales-ops/core/.env's DATABASE_URL for host/port/db name)
--
-- TRUNCATE ... CASCADE only cascades to tables that reference the ones
-- listed (i.e. nothing here cascades onto brands/users, since those are
-- referenced BY these tables, not the other way around).
TRUNCATE TABLE
  creators,
  creator_brand_campaigns,
  daily_sales_entries,
  official_live_sessions,
  affiliate_live_sessions,
  content_posts,
  kol_performance_entries
RESTART IDENTITY CASCADE;
