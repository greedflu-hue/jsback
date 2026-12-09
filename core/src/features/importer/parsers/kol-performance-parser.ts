// Ported from the removed importer/clean_kol_performance.py (see git
// history, commit 9e867d3) — web-upload mode only (brand pre-resolved by
// the caller). Per-brand background: month-block walking, EQQ's
// column-shift quirk, Laka's separate Focus Affi sheet.
import {
  listSheets,
  readSheet,
  colToNum,
  cleanNumber,
  excelSerialToDate,
  normalizeLabel,
  type SheetRow,
} from './xlsx-reader.js';
import type { RowIssueWarning } from './row-issue.js';
import {
  findHeaderRow,
  findMonthBlocks,
  monthNumberForBlock,
  assignPeriodMonths,
  resolveBlockColumns,
  findTrailingResultsColumns,
  nextCol,
  MONTH_ABBR,
} from './kol-sheet-blocks.js';

export interface KolPerformanceEntryRow {
  brand: string;
  account_name_raw: string;
  platform_raw: string;
  period_month: string;
  entry_type: 'paid' | 'barter' | 'affiliate_creator';
  round_status: string;
  rate_card: number | '';
  period_post: string;
  period_code: string;
  commission_pct: number | '';
  commission_amount: number | '';
  ads_cost: number | '';
  post_link: string;
  has_ads: boolean;
  gencode: string;
  impressions: number | '';
  reach: number | '';
  engagement: number | '';
  likes: number | '';
  comments: number | '';
  shares: number | '';
  saves: number | '';
  product_write_off_cost: number | '';
  gmv: number | '';
  best_selling_sku: string;
  best_selling_sku_revenue: number | '';
  product_name: string;
  qty: number | '';
  product_cost: number | '';
  ship_status: string;
  tracking_no: string;
  address: string;
  source_file: string;
  source_row: number;
}

export interface UnknownRoundStatusWarning {
  brand: string;
  raw_status: string;
  account: string;
  source_file: string;
  source_row: number;
}

const KOL_FIELD_LABELS: Record<string, string[]> = {
  account: ['account'],
  platform: ['channel'],
  status: ['status'],
  period_post: ['period post'],
  rate_card: ['rate card'],
  period_code: ['period code'],
  product_name: ['product'],
  qty: ['qty'],
  product_cost: ['product cost'],
  ship_status: ['shipment'],
  tracking_no: ['tracking'],
  address: ['address'],
  post_link: ['link'],
  gencode: ['gencode'],
  has_ads: ['boost status', 'ads'],
  impressions: ['impression'],
  // Only EQQ/Laka have this (one combined total, no separate comment/
  // share/save columns).
  engagement: ['engagement'],
  comments: ['comment'],
  shares: ['share'],
  saves: ['save'],
};

// Labels for Laka's trailing "Results" mini-table. "likes" only ever
// resolves from here: no brand's regular recurring block has a Like
// column at all.
const TRAILING_RESULTS_FIELD_LABELS: Record<string, string[]> = {
  likes: ['like'],
  comments: ['comment'],
  shares: ['share'],
  saves: ['save'],
};

// round_status is stored verbatim (free text) — this set only decides which
// values get flagged for a human to look at. Confirmed / Payment Pending /
// Waiting CF / Pending turned up across several brands' real files, so they
// are normal vocabulary, not typos.
const KNOWN_ROUND_STATUSES = new Set([
  'Draft Pending',
  'Send Brief',
  'Send Product',
  'Published',
  'Done',
  'Confirmed',
  'Payment Pending',
  'Waiting CF',
  'Pending',
]);

const DEFAULT_YEAR = 2026; // every brand's real file covers 2026

const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30);

function excelSerialToDateSafe(serial: number): Date | null {
  if (!Number.isFinite(serial)) return null; // Python: ValueError/OverflowError on nan/inf
  const d = new Date(EXCEL_EPOCH_MS + Math.trunc(serial) * 86_400_000);
  return Number.isNaN(d.getTime()) ? null : d; // out-of-range -> Invalid Date, matches OverflowError
}

// A real Excel date (serial), or a date typed as text WITH a year
// ("20/08/2026") — Excel keeps those as text, not a date. No year, a month
// name or a campaign word ("20/08", "October", "Mid Month") isn't guessed.
function readPeriodPost(raw: string | undefined): Date | null {
  const serial = cleanNumber(raw);
  if (serial) return excelSerialToDateSafe(serial);
  try {
    return excelSerialToDate(raw ?? '');
  } catch {
    return null;
  }
}

export function extractBrandPaidBarter(
  brand: string,
  path: string,
  sheetName: string,
  reviewStatus: UnknownRoundStatusWarning[],
  rowIssues: RowIssueWarning[],
): KolPerformanceEntryRow[] {
  const filename = path.split('/').pop()!;
  const sheets = listSheets(path);
  if (!sheets.includes(sheetName)) return [];

  // Laka runs mass KOL-seeding campaigns (some blocks legitimately hold
  // 300+ accounts) — a low cap here silently truncates those blocks, not
  // a safety net.
  const rows = readSheet(path, sheetName, 2000);
  const headerIdx = findHeaderRow(rows);
  if (headerIdx === null) return [];

  const blocks = findMonthBlocks(rows[headerIdx]);
  const monthNumbers = blocks.map(([, endCol]) =>
    monthNumberForBlock(rows[0], endCol),
  );
  const periodMonths = assignPeriodMonths(monthNumbers, DEFAULT_YEAR);

  const out: KolPerformanceEntryRow[] = [];
  blocks.forEach(([startCol, endCol], blockIdx) => {
    const periodMonth = periodMonths[blockIdx];
    const { resolved: colsResolved } = resolveBlockColumns(
      rows[headerIdx],
      startCol,
      endCol,
      KOL_FIELD_LABELS,
    );
    let cols = colsResolved;

    // Laka's most recent month-block is followed by a one-off "Results"
    // mini-table that isn't part of any repeating block — only ever
    // resolved here, on the last block, keyed by this specific column
    // range.
    const trailingCols =
      blockIdx === blocks.length - 1
        ? findTrailingResultsColumns(
            rows[headerIdx],
            endCol,
            TRAILING_RESULTS_FIELD_LABELS,
          )
        : {};

    // Only while the header still lacks "PIC" — once someone adds the
    // label back, the columns line up and shifting again would break them.
    const hasPicHeader = Object.values(rows[headerIdx]).some(
      (v) => normalizeLabel(v) === 'pic',
    );
    if (brand === 'EQQ' && !hasPicHeader) {
      // EQQ's header is missing a "PIC" label between CHANNEL and
      // STATUS, which shifts exactly 2 fields — confirmed by checking every
      // column's label against its real data, not just the 2 known-bad ones.
      if ('status' in cols) cols = { ...cols, status: nextCol(cols.status) };
      if ('period_post' in cols)
        cols = { ...cols, period_post: nextCol(cols.period_post) };
    }
    if (!('account' in cols)) return;

    // trailingCols wins on overlap — always more specific than the
    // regular block resolution.
    cols = { ...cols, ...trailingCols };

    for (let i = headerIdx + 1; i < rows.length; i++) {
      const row: SheetRow = rows[i];
      const account = (row[cols.account] ?? '').trim();
      if (!account) continue;
      if (
        account.toUpperCase() === 'ACCOUNT' ||
        account.toUpperCase() === 'TOTAL'
      ) {
        continue;
      }
      if (!(cols.platform ? row[cols.platform] : undefined)?.trim()) {
        rowIssues.push({
          brand,
          reason: 'CHANNEL is empty, row not imported',
          value: account,
          source_file: filename,
          source_row: i,
        });
        continue;
      }

      const rateCard = cols.rate_card ? cleanNumber(row[cols.rate_card]) : null;
      const entryType: 'paid' | 'barter' = rateCard ? 'paid' : 'barter';

      const roundStatus =
        (cols.status ? row[cols.status] : undefined)?.trim() ?? '';
      if (roundStatus && !KNOWN_ROUND_STATUSES.has(roundStatus)) {
        reviewStatus.push({
          brand,
          raw_status: roundStatus,
          account,
          source_file: filename,
          source_row: i,
        });
      }

      const periodPostDate = cols.period_post
        ? readPeriodPost(row[cols.period_post])
        : null;
      const periodPost = periodPostDate
        ? periodPostDate.toISOString().slice(0, 10)
        : null;
      const periodPostText = cols.period_post
        ? (row[cols.period_post] ?? '').trim()
        : '';
      if (periodPostText && !periodPostDate) {
        rowIssues.push({
          brand,
          reason: 'PERIOD POST is not a date, month left empty',
          value: `${account}: ${periodPostText}`,
          source_file: filename,
          source_row: i,
        });
      }

      // EQQ's sheet has no month label anywhere in row 0 (never set up
      // with the month-repeating template at all) — fall back to the
      // row's own period_post date rather than leaving period_month
      // blank and dropping the row entirely downstream.
      const rowPeriodMonth =
        periodMonth ??
        (periodPostDate
          ? new Date(
              Date.UTC(
                periodPostDate.getUTCFullYear(),
                periodPostDate.getUTCMonth(),
                1,
              ),
            )
          : null);

      out.push({
        brand,
        account_name_raw: account,
        platform_raw: (cols.platform ? row[cols.platform] : undefined) ?? '',
        period_month: rowPeriodMonth
          ? rowPeriodMonth.toISOString().slice(0, 10)
          : '',
        entry_type: entryType,
        round_status: roundStatus,
        rate_card: rateCard ?? '',
        period_post: periodPost ?? '',
        period_code:
          (cols.period_code ? row[cols.period_code] : undefined)?.trim() ?? '',
        commission_pct: '',
        commission_amount: '',
        ads_cost: '',
        post_link:
          (cols.post_link ? row[cols.post_link] : undefined)?.trim() ?? '',
        has_ads: Boolean(
          ((cols.has_ads ? row[cols.has_ads] : undefined) ?? '')
            .trim()
            .replace(/^-+|-+$/g, ''),
        ),
        gencode: (cols.gencode ? row[cols.gencode] : undefined)?.trim() ?? '',
        impressions:
          (cols.impressions ? cleanNumber(row[cols.impressions]) : null) ?? '',
        reach: '',
        engagement:
          (cols.engagement ? cleanNumber(row[cols.engagement]) : null) ?? '',
        likes: (cols.likes ? cleanNumber(row[cols.likes]) : null) ?? '',
        comments:
          (cols.comments ? cleanNumber(row[cols.comments]) : null) ?? '',
        shares: (cols.shares ? cleanNumber(row[cols.shares]) : null) ?? '',
        saves: (cols.saves ? cleanNumber(row[cols.saves]) : null) ?? '',
        product_write_off_cost: '',
        gmv: '',
        best_selling_sku: '',
        best_selling_sku_revenue: '',
        product_name:
          (cols.product_name ? row[cols.product_name] : undefined)?.trim() ??
          '',
        qty: (cols.qty ? cleanNumber(row[cols.qty]) : null) ?? '',
        product_cost:
          (cols.product_cost ? cleanNumber(row[cols.product_cost]) : null) ??
          '',
        ship_status:
          (cols.ship_status ? row[cols.ship_status] : undefined)?.trim() ?? '',
        tracking_no:
          (cols.tracking_no ? row[cols.tracking_no] : undefined)?.trim() ?? '',
        address: (cols.address ? row[cols.address] : undefined)?.trim() ?? '',
        source_file: filename,
        source_row: i,
      });
    }
  });

  return out;
}

const MONTH_NAME_RE = /month\s*:\s*([a-z]+)'?(\d{2})?/i;

export function extractLakaFocusAffi(
  path: string,
  sheetName: string,
): KolPerformanceEntryRow[] {
  const filename = path.split('/').pop()!;
  const sheets = listSheets(path);
  if (!sheets.includes(sheetName)) return [];

  const rows = readSheet(path, sheetName, 500);
  if (rows.length < 2) return [];
  const row0 = rows[0];
  const row1 = rows[1];

  // Month blocks here are marked by a "Month : <name>'<yy>" label in row0
  // sitting on the block's FIRST column (not a spacer after it, unlike
  // the KOL sheet).
  const monthCols = Object.keys(row0)
    .filter((c) => row0[c] && MONTH_NAME_RE.test(row0[c]))
    .sort((a, b) => colToNum(a) - colToNum(b));
  if (monthCols.length === 0) return [];

  const row1Cols = Object.keys(row1);
  const maxRow1Col = row1Cols.reduce(
    (best, c) => (colToNum(c) > colToNum(best) ? c : best),
    row1Cols[0],
  );

  const blocks: [Date, string, string][] = [];
  monthCols.forEach((startCol, idx) => {
    const m = MONTH_NAME_RE.exec(row0[startCol]);
    if (!m) return;
    const mon = m[1].slice(0, 3).toLowerCase();
    if (!(mon in MONTH_ABBR)) return;
    const year = m[2] ? 2000 + Number(m[2]) : DEFAULT_YEAR;
    const endCol = idx + 1 < monthCols.length ? monthCols[idx + 1] : maxRow1Col;
    blocks.push([
      new Date(Date.UTC(year, MONTH_ABBR[mon] - 1, 1)),
      startCol,
      endCol,
    ]);
  });

  const accountCol = Object.entries(row1).find(
    ([, v]) => normalizeLabel(v) === 'account',
  )?.[0];
  if (accountCol === undefined) return [];

  const out: KolPerformanceEntryRow[] = [];
  blocks.forEach(([periodMonth, startCol, endCol], blockIdx) => {
    const isLast = blockIdx === blocks.length - 1;
    const byLabel = new Map<string, string>();
    for (const c of Object.keys(row1).sort(
      (a, b) => colToNum(a) - colToNum(b),
    )) {
      const inRange = isLast
        ? colToNum(c) >= colToNum(startCol)
        : colToNum(c) >= colToNum(startCol) && colToNum(c) < colToNum(endCol);
      if (!inRange) continue;
      const v = row1[c];
      if (v) {
        const label = normalizeLabel(v);
        if (!byLabel.has(label)) byLabel.set(label, c);
      }
    }
    const gmvCol = byLabel.get('total gmv');
    const commissionCol = byLabel.get('commission');
    if (gmvCol === undefined) return;

    for (let i = 2; i < rows.length; i++) {
      const row = rows[i];
      const account = (row[accountCol] ?? '').trim();
      if (
        !account ||
        account.toUpperCase() === 'ACCOUNT' ||
        account.toUpperCase() === 'TOTAL' ||
        account.includes(':')
      ) {
        continue;
      }
      const gmv = cleanNumber(row[gmvCol]);
      if (gmv === null) continue;
      const commission = commissionCol ? cleanNumber(row[commissionCol]) : null;
      const commissionPct =
        commission && gmv
          ? Math.round((commission / gmv) * 100 * 10000) / 10000
          : '';

      out.push({
        brand: 'Laka',
        account_name_raw: account,
        platform_raw: 'TikTok', // Laka's Focus Affi is TikTok-only
        period_month: periodMonth.toISOString().slice(0, 10),
        entry_type: 'affiliate_creator',
        round_status: '',
        rate_card: '',
        period_post: '',
        period_code: '',
        commission_pct: commissionPct,
        commission_amount: commission ?? '',
        ads_cost: '',
        post_link: '',
        has_ads: false,
        gencode: '',
        impressions: '',
        reach: '',
        engagement: '',
        likes: '',
        comments: '',
        shares: '',
        saves: '',
        product_write_off_cost: '',
        gmv,
        best_selling_sku: '',
        best_selling_sku_revenue: '',
        product_name: '',
        qty: '',
        product_cost: '',
        ship_status: '',
        tracking_no: '',
        address: '',
        source_file: filename,
        source_row: i,
      });
    }
  });

  return out;
}

export interface ParseKolPerformanceResult {
  entries: KolPerformanceEntryRow[];
  warnings: {
    unknownRoundStatus: UnknownRoundStatusWarning[];
    rowIssues: RowIssueWarning[];
  };
}

export function parseKolPerformance(
  brand: string,
  path: string,
  sheetName: string,
): ParseKolPerformanceResult {
  const reviewStatus: UnknownRoundStatusWarning[] = [];
  const rowIssues: RowIssueWarning[] = [];
  let entries = extractBrandPaidBarter(
    brand,
    path,
    sheetName,
    reviewStatus,
    rowIssues,
  );

  if (brand === 'Laka') {
    entries = entries.concat(extractLakaFocusAffi(path, 'Focus Affi'));
  }

  return {
    entries,
    warnings: { unknownRoundStatus: reviewStatus, rowIssues },
  };
}
