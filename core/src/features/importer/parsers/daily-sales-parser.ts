// Ported from the removed importer/clean_daily_sales.py (see git history,
// commit 9e867d3, for its docstring on per-brand background: 3-row
// hierarchical header, ad_channel grouping, the *_total-vs-siblings dedup
// pass). Deviations called out inline.
import { DATE_LIKE_TEXT, type RowIssueWarning } from './row-issue.js';
import {
  listSheets,
  readSheet,
  colToNum,
  cleanNumber,
  excelSerialToDate,
  type SheetRow,
} from './xlsx-reader.js';

export interface DailySalesEntryRow {
  brand: string;
  entry_date: string;
  platform: string;
  category: string;
  ad_channel: string;
  revenue: number | '';
  expense: number | '';
  impressions_views: number | '';
  source_file: string;
  source_row: number;
}

export interface UnmappedAdChannelWarning {
  brand: string;
  raw_label: string;
  guessed_value: string;
  reason: string;
  entry_date: string;
  source_file: string;
  source_row: number;
}

export interface UnmappedDailySalesPlatformWarning {
  brand: string;
  category: string;
  raw_label: string;
  source_file: string;
  source_row: number;
}

const CATEGORY_MAP: Record<string, string> = {
  'normal basket': 'basket',
  'official live': 'official_live',
  'affiliate live': 'affiliate_live',
  ads: 'ads',
  // Typed per-platform GMV total, not stored as-is: used to derive the
  // 'unallocated' difference against the basket/live columns below.
  'totals gmv': 'total',
};

const PLATFORM_ALIASES: Record<string, string> = {
  shopee: 'shopee',
  lazada: 'lazada',
  tiktok: 'tiktok',
  offline: 'offline',
  thaimart: 'thaimart',
};

// 5 brands (RDL/BOH/Dinto/Shugar/CLM) share this verbatim.
const STANDARD_AD_CHANNEL_MAP: Record<string, string> = {
  'Meta CPAS': 'meta_cpas',
  'Meta - Awareness': 'meta_awareness',
  'Shopee Total Result': 'shopee_total',
  'All CPC Ads Result': 'shopee_cpc',
  'Search Brand Ads Result': 'shopee_search_brand',
  'Live Ads Result': 'shopee_live',
  Lazada: 'lazada_ads',
  'TikTok  Total Result': 'tiktok_total',
  'TikTok  - Awareness': 'tiktok_awareness',
  'Product GMV Max': 'tiktok_gmv_max',
  'LIVE GMV Max': 'tiktok_live_gmv_max',
};

// Laka writes every label differently but the mapping is 100% confirmed.
// Laka doesn't run Meta - Awareness at all (block absent, not blank).
const LAKA_AD_CHANNEL_MAP: Record<string, string> = {
  'Meta CPAS': 'meta_cpas',
  'Shopee (Total)': 'shopee_total',
  'Shopee (CPC)': 'shopee_cpc',
  'Shopee (Search brand ads)': 'shopee_search_brand',
  'Shopee (Live)': 'shopee_live',
  Lazada: 'lazada_ads',
  'Tiktok (Total)': 'tiktok_total',
  'Tiktok Awareness': 'tiktok_awareness',
  'Tiktok (GMV MAX)': 'tiktok_gmv_max',
  'Tiktok (GMV Live)': 'tiktok_live_gmv_max',
};

// EQQ matches the standard labels but words 3 of them differently —
// confirmed by the data owner (2026-10-27): Product Ads/Shop+ Ads/Live
// Ads are EQQ's names for the standard All CPC/Search Brand/Live Ads
// Result columns, same column position and meaning.
const EQQ_AD_CHANNEL_MAP: Record<string, string> = {
  ...Object.fromEntries(
    Object.entries(STANDARD_AD_CHANNEL_MAP).filter(
      ([k]) =>
        ![
          'All CPC Ads Result',
          'Search Brand Ads Result',
          'Live Ads Result',
        ].includes(k),
    ),
  ),
  'Product Ads': 'shopee_cpc',
  'Shop+ Ads': 'shopee_search_brand',
  'Live Ads': 'shopee_live',
};

const BRAND_AD_CHANNEL_MAP: Record<string, Record<string, string>> = {
  RDL: STANDARD_AD_CHANNEL_MAP,
  BOH: STANDARD_AD_CHANNEL_MAP,
  Dinto: STANDARD_AD_CHANNEL_MAP,
  Shugar: STANDARD_AD_CHANNEL_MAP,
  CLM: STANDARD_AD_CHANNEL_MAP,
  Laka: LAKA_AD_CHANNEL_MAP,
  EQQ: EQQ_AD_CHANNEL_MAP,
};

// Derived from the canonical ad_channel — there's no explicit platform
// column under the Ads category, only the ad_channel name.
const AD_CHANNEL_TO_PLATFORM: Record<string, string> = {
  meta_cpas: 'meta',
  meta_awareness: 'meta',
  shopee_total: 'shopee',
  shopee_cpc: 'shopee',
  shopee_search_brand: 'shopee',
  shopee_live: 'shopee',
  lazada_ads: 'lazada',
  tiktok_total: 'tiktok',
  tiktok_awareness: 'tiktok',
  tiktok_gmv_max: 'tiktok',
  tiktok_live_gmv_max: 'tiktok',
  shopee_other: 'shopee',
  tiktok_other: 'tiktok',
};

// row2 metric label -> which daily_sales_entries field it feeds. "roas"
// and "cpm" are read but intentionally discarded — computed-live, never
// stored.
const METRIC_MATCHERS: [string, string][] = [
  ['expense', 'expense'],
  ['impr', 'impressions_views'], // matches "Impr./View" and "Impression"
  ['rev', 'revenue'], // matches "Rev." and "Purchase Rev."
  ['gmv', 'revenue'], // Laka's revenue-equivalent column under Ads
];
const IGNORED_METRICS = ['roas', 'cpm'];

// row1 sub-label under "Ads" that's a rollup, not a real ad_channel —
// skipped outright rather than flagged.
const ROLLUP_AD_CHANNEL_LABELS = new Set(['Total (Ads)']);

// THB — below this, a "*_total" ad_channel's value vs its siblings' sum
// is treated as "the same number" (float rounding), not a real
// difference.
const DUPLICATE_TOTAL_TOLERANCE = 1.0;

// Never collides with a real field name ("revenue"/"expense"/
// "impressions_views") — see the comment where it's used.
const IGNORED_METRIC_SENTINEL = '__ignored_metric__';

// Merged cells only carry their text in the first column of the span —
// every other column reads blank. Carry the last non-blank value across
// those blanks so every column knows which block it's in. (Horizontal
// fill across one row's columns — NOT the same operation as
// xlsx-reader's forwardFillColumn, which fills vertically down one
// column across rows.)
function forwardFillRow(
  row: SheetRow,
  cols: string[],
): Record<string, string | null> {
  const filled: Record<string, string | null> = {};
  let current: string | null = null;
  for (const c of cols) {
    const val = row[c];
    if (val) current = val;
    filled[c] = current;
  }
  return filled;
}

interface ColumnSchemaEntry {
  category: string;
  subLabel: string;
  metricKey: string | null;
}

// Return {col: {category, subLabel, metricKey}} for every data column, or
// omitted where the column isn't part of a known category (rollup
// columns, leading date/GMV columns, brand-specific extras).
function buildColumnSchema(rows: SheetRow[]): Map<string, ColumnSchemaEntry> {
  const cols = [
    ...new Set([
      ...Object.keys(rows[0]),
      ...Object.keys(rows[1]),
      ...Object.keys(rows[2]),
    ]),
  ].sort((a, b) => colToNum(a) - colToNum(b));
  const row0Filled = forwardFillRow(rows[0], cols);
  const row1Filled = forwardFillRow(rows[1], cols);

  const schema = new Map<string, ColumnSchemaEntry>();
  for (const c of cols) {
    const categoryLabel = (row0Filled[c] ?? '').trim().toLowerCase();
    const category = CATEGORY_MAP[categoryLabel];
    if (category === undefined) continue; // rollup / date / brand-specific extra — skip

    const subLabel = (row1Filled[c] ?? '').trim();
    if (category === 'ads') {
      if (ROLLUP_AD_CHANNEL_LABELS.has(subLabel)) continue;
      const metricLabel = (rows[2][c] ?? '').trim().toLowerCase();
      const metricKey =
        METRIC_MATCHERS.find(([needle]) => metricLabel.includes(needle))?.[1] ??
        null;
      if (
        metricKey === null &&
        !IGNORED_METRICS.some((m) => metricLabel.includes(m))
      ) {
        continue; // not a metric column we recognize at all
      }
      schema.set(c, { category, subLabel, metricKey });
    } else {
      // basket/official_live/affiliate_live: the column's single value IS
      // the revenue for that platform that day, no metric label.
      schema.set(c, { category, subLabel, metricKey: 'revenue' });
    }
  }

  return schema;
}

// Column A is an Excel date serial on a real day; period-subtotal rows
// ("BAU 1", "DD", "BAU 2", ...) put text there instead.
function isDataRow(row: SheetRow): boolean {
  const a = row.A;
  // Number('') is 0, not NaN — a blank/stub cell must still fail here,
  // same as Python's float('') raising ValueError.
  if (a === undefined || a.trim() === '') return false;
  return !Number.isNaN(Number(a));
}

export function extractDailySalesRows(
  brand: string,
  path: string,
  sheetName: string,
  reviewAdChannel: UnmappedAdChannelWarning[],
  reviewPlatform: UnmappedDailySalesPlatformWarning[],
  rowIssues: RowIssueWarning[],
): DailySalesEntryRow[] {
  const filename = path.split('/').pop()!;
  const sheets = listSheets(path);
  if (!sheets.includes(sheetName)) return [];

  const rows = readSheet(path, sheetName);
  if (rows.length < 4) return [];

  const schema = buildColumnSchema(rows);
  // STANDARD_AD_CHANNEL_MAP as the base for every brand, with any
  // brand-specific map (Laka, EQQ) merged on top as overrides — not an
  // either/or lookup. Laka/EQQ's own real files currently spell these
  // labels differently from the standard wording, so their overrides
  // still take over during that transition; a brand with no override at
  // all (new, or Laka/EQQ once they're on the same Template format
  // everyone else is moving to) still resolves correctly via the base
  // layer, with nothing falling through to reviewAdChannel below for no
  // reason other than "this brand has no entry yet".
  const adMap = {
    ...STANDARD_AD_CHANNEL_MAP,
    ...(BRAND_AD_CHANNEL_MAP[brand] ?? {}),
  };

  // Group ads columns by sub_label so Expense/Rev./Impr. for the same
  // ad_channel land in one output row instead of three.
  const adsGroups = new Map<string, [string, string | null][]>();
  const plainCols: [string, string, string, string | null][] = [];
  const totalCols: [string, string][] = [];
  for (const [c, { category, subLabel, metricKey }] of schema) {
    if (category === 'ads') {
      if (!adsGroups.has(subLabel)) adsGroups.set(subLabel, []);
      adsGroups.get(subLabel)!.push([c, metricKey]);
    } else if (category === 'total') {
      totalCols.push([c, subLabel]);
    } else {
      plainCols.push([c, category, subLabel, metricKey]);
    }
  }

  const out: DailySalesEntryRow[] = [];
  for (let i = 3; i < rows.length; i++) {
    const row = rows[i];
    if (!isDataRow(row)) {
      // Subtotal rows ("BAU 1", "DD") also put text in column A on purpose;
      // only text that is plainly a date typed as text is a lost day.
      const typed = (row.A ?? '').trim();
      if (DATE_LIKE_TEXT.test(typed)) {
        rowIssues.push({
          brand,
          reason: 'date is not a real date, row not imported',
          value: typed,
          source_file: filename,
          source_row: i,
        });
      }
      continue;
    }
    const entryDate = excelSerialToDate(row.A);
    const entryDateIso = entryDate.toISOString().slice(0, 10);

    for (const [c, category, platformLabel] of plainCols) {
      const value = cleanNumber(row[c]);
      if (value === null) continue;
      const platform = PLATFORM_ALIASES[platformLabel.trim().toLowerCase()];
      if (platform === undefined) {
        reviewPlatform.push({
          brand,
          category,
          raw_label: platformLabel,
          source_file: filename,
          source_row: i,
        });
        continue;
      }
      out.push({
        brand,
        entry_date: entryDateIso,
        platform,
        category,
        ad_channel: '',
        revenue: value,
        expense: '',
        impressions_views: '',
        source_file: filename,
        source_row: i,
      });
    }

    // The sheet's own typed total per platform vs what its basket/live
    // columns add up to — the gap (even negative) is kept so GMV equals the
    // typed total. A blank total cell means "not filled in": no entry.
    const partsByPlatform = new Map<string, number>();
    for (const e of out) {
      if (e.source_row !== i || e.category === 'ads') continue;
      partsByPlatform.set(
        e.platform,
        (partsByPlatform.get(e.platform) ?? 0) + Number(e.revenue || 0),
      );
    }
    for (const [c, platformLabel] of totalCols) {
      const total = cleanNumber(row[c]);
      const platform = PLATFORM_ALIASES[platformLabel.trim().toLowerCase()];
      if (total === null || platform === undefined) continue;
      const gap =
        Math.round((total - (partsByPlatform.get(platform) ?? 0)) * 100) / 100;
      if (gap === 0) continue;
      out.push({
        brand,
        entry_date: entryDateIso,
        platform,
        category: 'unallocated',
        ad_channel: '',
        revenue: gap,
        expense: '',
        impressions_views: '',
        source_file: filename,
        source_row: i,
      });
    }

    // Pass 1: resolve each ad_channel's values for this row, keyed by the
    // canonical ad_channel (not sub_label) so a "*_total" column can be
    // compared against its siblings before either gets emitted.
    const rowAdValues = new Map<string, Record<string, number | null>>();
    for (const [subLabel, colMetrics] of adsGroups) {
      const values: Record<string, number | null> = {};
      for (const [c, metricKey] of colMetrics) {
        // metricKey is null for a recognized-but-discarded metric (ROAS/
        // CPM, see IGNORED_METRICS) — Python's dict comprehension still
        // creates a `None`-keyed entry for these (None is a valid dict
        // key), which counts toward "does this ad_channel have ANY value
        // today" below even though it's never read back out afterward.
        // Mirror that with a sentinel key, not by dropping the entry.
        values[metricKey ?? IGNORED_METRIC_SENTINEL] = cleanNumber(row[c]);
      }
      // No spend that day — blank, or a formula total showing 0 for a day
      // that hasn't been filled in yet (Shugar's rows for the rest of the
      // month). A 0 with nothing else carries no information.
      if (Object.values(values).every((v) => v === null || v === 0)) continue;

      const adChannel = adMap[subLabel];
      if (adChannel === undefined) {
        reviewAdChannel.push({
          brand,
          raw_label: subLabel,
          guessed_value: '',
          reason: 'unknown ad_channel label',
          entry_date: entryDateIso,
          source_file: filename,
          source_row: i,
        });
        continue;
      }

      rowAdValues.set(adChannel, values);
    }

    // Pass 2: drop a "*_total" ad_channel (shopee_total, tiktok_total)
    // whose revenue+expense is fully explained by summing its sibling
    // channels present the same day — the 2026-09-09 finding this fixes (double-counted ads
    // GMV/expense once a brand started also filling in the breakdown).
    //
    // The part of a total the siblings DON'T explain is kept as
    // "<platform>_other": a sheet that only fills in the total (Laka's
    // Shopee before 13 Jul) would otherwise lose that platform's ads spend
    // entirely, since the rollup totals themselves are never summed. Only a
    // positive gap counts — a total below its siblings is a sheet formula
    // that skipped a column (Shugar's missing Search Brand), not extra spend.
    for (const adChannel of [...rowAdValues.keys()].filter((c) =>
      c.endsWith('_total'),
    )) {
      const prefix = adChannel.slice(0, -'_total'.length);
      const siblings = [...rowAdValues.keys()].filter(
        (c) => c !== adChannel && c.startsWith(prefix),
      );
      const totalValues = rowAdValues.get(adChannel)!;
      const siblingRevenue = siblings.reduce(
        (acc, s) => acc + (rowAdValues.get(s)!.revenue ?? 0),
        0,
      );
      const siblingExpense = siblings.reduce(
        (acc, s) => acc + (rowAdValues.get(s)!.expense ?? 0),
        0,
      );
      const totalRevenue = totalValues.revenue ?? 0;
      const totalExpense = totalValues.expense ?? 0;

      const gapRevenue = totalRevenue - siblingRevenue;
      const gapExpense = totalExpense - siblingExpense;
      const otherRevenue =
        gapRevenue >= DUPLICATE_TOTAL_TOLERANCE ? gapRevenue : null;
      const otherExpense =
        gapExpense >= DUPLICATE_TOTAL_TOLERANCE ? gapExpense : null;
      if (
        `${prefix}_other` in AD_CHANNEL_TO_PLATFORM &&
        (otherRevenue !== null || otherExpense !== null)
      ) {
        rowAdValues.set(`${prefix}_other`, {
          revenue: otherRevenue,
          expense: otherExpense,
          impressions_views: null,
        });
      }

      if (siblings.length === 0) continue;
      if (
        Math.abs(totalRevenue - siblingRevenue) < DUPLICATE_TOTAL_TOLERANCE &&
        Math.abs(totalExpense - siblingExpense) < DUPLICATE_TOTAL_TOLERANCE
      ) {
        rowAdValues.delete(adChannel);
      }
    }

    // Pass 3: emit whatever survived pass 2.
    for (const [adChannel, values] of rowAdValues) {
      out.push({
        brand,
        entry_date: entryDateIso,
        platform: AD_CHANNEL_TO_PLATFORM[adChannel],
        category: 'ads',
        ad_channel: adChannel,
        revenue: values.revenue ?? '',
        expense: values.expense ?? '',
        impressions_views:
          values.impressions_views !== undefined &&
          values.impressions_views !== null
            ? Math.trunc(values.impressions_views)
            : '',
        source_file: filename,
        source_row: i,
      });
    }
  }

  return out;
}
