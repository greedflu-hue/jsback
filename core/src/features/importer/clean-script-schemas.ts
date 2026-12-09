import { z } from 'zod';

// Runtime contract for each parser's per-row output (see
// parsers/run-clean-script.ts) — mirrors the exact row shape each parser
// emits, not the TS consumer types, since those under-declare on purpose
// wherever a field is deliberately unused (e.g. content_posts.source_file).
// `.strict()` on every schema is the actual point: a field renamed, added,
// or removed in a parser now throws loudly here instead of silently
// vanishing into an `as never` cast the way kol_performance_entries.
// product_name/qty/product_cost/ship_status/tracking_no/address once did.

// clean_number()/similar helpers emit either a real number or "" (never
// omit the key) — both are valid on the wire, but every upsert.service.ts
// consumer declares these fields as `string` (toDecimalInput/toIntInput/
// etc. do `String(v)` internally anyway), so normalize to string here
// rather than widening every consumer's type to `string | number`.
const numericish = z
  .union([z.string(), z.number()])
  .transform((v) => String(v));

export const CreatorRowSchema = z
  .object({
    account_name: z.string(),
    platform: z.string(),
    follower_count: numericish,
    pic_name: z.string(),
    source_row: z.number(),
  })
  .strict();

export const DailySalesEntryRowSchema = z
  .object({
    brand: z.string(),
    entry_date: z.string(),
    platform: z.string(),
    category: z.string(),
    ad_channel: z.string(),
    revenue: numericish,
    expense: numericish,
    impressions_views: numericish,
    source_file: z.string(),
    source_row: z.number(),
  })
  .strict();

// Shared by official_live_sessions and affiliate_live_sessions — both
// come out of the same extract_sheet() in parsers/live-sessions-parser.ts.
export const LiveSessionRowSchema = z
  .object({
    brand: z.string(),
    entry_date: z.string(),
    platform: z.string(),
    campaign: z.string(),
    start_time: z.string(),
    end_time: z.string(),
    mc_name: z.string(),
    cost: numericish,
    status: z.string(),
    revenue: numericish,
    viewers: numericish,
    avg_view_duration_sec: numericish,
    comment_rate: numericish,
    tap_through_rate: numericish,
    tap_through_rate_preview: numericish,
    order_rate: numericish,
    remarks: z.string(),
    source_file: z.string(),
    source_row: z.number(),
  })
  .strict();

// affiliate_live_sessions only — is_paid distinguishes the Paid Affi
// Report sheet from the Unpaid-but-SPC one, set by live-sessions-parser.ts
// from which sheet-map key the row came from (live_affiliate_paid vs
// live_affiliate_unpaid), not guessed from source_file naming.
export const AffiliateLiveSessionRowSchema = LiveSessionRowSchema.extend({
  is_paid: z.boolean(),
}).strict();

export const ContentPostRowSchema = z
  .object({
    brand: z.string(),
    post_date: z.string(),
    campaign: z.string(),
    content_name: z.string(),
    content_type: z.string(),
    content_pillar: z.string(),
    format: z.string(),
    platform: z.string(),
    post_link: z.string(),
    status: z.string(),
    remarks: z.string(),
    has_ads: z.boolean(),
    views: numericish,
    likes: numericish,
    comments: numericish,
    shares: numericish,
    saves: numericish,
    views_30d: numericish,
    likes_30d: numericish,
    comments_30d: numericish,
    shares_30d: numericish,
    saves_30d: numericish,
    source_file: z.string(),
    source_row: z.number(),
  })
  .strict();

export const KolPerformanceEntryRowSchema = z
  .object({
    brand: z.string(),
    account_name_raw: z.string(),
    platform_raw: z.string(),
    period_month: z.string(),
    entry_type: z.string(),
    round_status: z.string(),
    rate_card: numericish,
    period_post: z.string(),
    period_code: z.string(),
    commission_pct: numericish,
    commission_amount: numericish,
    ads_cost: numericish,
    post_link: z.string(),
    has_ads: z.boolean(),
    gencode: z.string(),
    impressions: numericish,
    reach: numericish,
    // EQQ/Laka only — one combined total, see kol_performance_entries.
    // engagement's own schema comment for why it's separate from likes/
    // comments/shares/saves rather than folded into one of them.
    engagement: numericish,
    likes: numericish,
    comments: numericish,
    shares: numericish,
    saves: numericish,
    product_write_off_cost: numericish,
    gmv: numericish,
    best_selling_sku: z.string(),
    best_selling_sku_revenue: numericish,
    // Shipment fields — upsertKolPerformance writes these into the linked
    // kol_product_shipments row (ship_status is split into status + shipBy
    // there).
    product_name: z.string(),
    qty: numericish,
    product_cost: numericish,
    ship_status: z.string(),
    tracking_no: z.string(),
    address: z.string(),
    source_file: z.string(),
    source_row: z.number(),
  })
  .strict();
