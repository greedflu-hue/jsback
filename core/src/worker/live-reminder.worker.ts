// Runs every 1 minute: finds official_live_sessions nearing start
// (60/30/5 min out), writes a row to `notifications`, fans it out to
// `notification_deliveries` (in_app + email). See schema.dbml notes on
// both tables (added 2026-09-02).
// TODO: implement as a simple cron (node-cron, or pg_cron if on Supabase)
// — no message queue needed, see System_Design_Reference.md §9.
