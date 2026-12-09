// TS port of importer/clean_content_posts.py's extract_brand_rows()/
// run_single_file() — see that file's module docstring for the full
// per-brand background (2-row header, Results-block metric matching,
// forward-fill groups, the group-scoped source_row counter). Kept as
// close to a line-for-line port as possible; deviations called out
// inline.
import {
  listSheets,
  readSheet,
  colToNum,
  normalizeLabel,
  cleanNumber,
  excelSerialToDate,
  forwardFillColumn,
  type SheetRow,
} from './xlsx-reader.js';

import type { RowIssueWarning } from './row-issue.js';

export interface ContentPostRow {
  brand: string;
  post_date: string;
  campaign: string;
  content_name: string;
  content_type: string;
  content_pillar: string;
  format: string;
  platform: string;
  post_link: string;
  status: string;
  remarks: string;
  has_ads: boolean;
  views: number | '';
  likes: number | '';
  comments: number | '';
  shares: number | '';
  saves: number | '';
  views_30d: number | '';
  likes_30d: number | '';
  comments_30d: number | '';
  shares_30d: number | '';
  saves_30d: number | '';
  source_file: string;
  source_row: number;
}

export interface UnmappedFormatWarning {
  brand: string;
  raw_format: string;
  post_date: string;
  source_file: string;
  source_row: number;
}

export interface UnmappedContentPlatformWarning {
  brand: string;
  raw_label: string;
  post_date: string;
  source_file: string;
  source_row: number;
}

const FIELD_LABELS: Record<string, string[]> = {
  day: ['day'],
  campaign: ['campaign'],
  post_date: ['post date'],
  content_pillar: ['content pillar'],
  platform: ['platform'],
  format: ['format'],
  content_name: ['details (content name)', 'details'],
  remarks: ['remarks'],
  status: ['status'],
  post_link: ['link to post'],
  ads: ['ads'],
};

// schema.dbml Enum content_platform_code — normalized (lowercased,
// spaces around "/" collapsed) so "TikTok / Reels" and a hypothetical
// "TikTok/Reels" both match the same key.
const CONTENT_PLATFORM_MAP: Record<string, string> = {
  'ig/facebook': 'ig_facebook',
  // Some brands list the two on separate rows; the enum has one value for both.
  instagram: 'ig_facebook',
  facebook: 'ig_facebook',
  'tiktok/reels': 'tiktok_reels',
  tiktok: 'tiktok_reels',
  x: 'x',
  'twitter (x)': 'x',
  twitter: 'x',
  thread: 'thread',
};

// Format -> content_type. Video-shaped formats -> video, static/image-
// shaped -> post. Anything unrecognized is flagged, not guessed.
const FORMAT_TO_CONTENT_TYPE: Record<string, string> = {
  'short video': 'video',
  reels: 'video',
  'live clip': 'video',
  image: 'post',
  'info graphic': 'post',
  carousel: 'post',
  'short article': 'post',
  'long article': 'post',
  motion: 'video',
};

// row1 metric label -> content_posts field, for the two Results blocks.
// Matched by substring because "Impr. / View" and "Engagement\n(...)"
// carry brand-specific suffixes.
const METRIC_LABELS: Record<string, string> = {
  impr: 'views', // "Impr. / View"
  like: 'likes',
  comment: 'comments',
  share: 'shares',
  save: 'saves',
};
const IGNORED_METRIC_LABELS = ['engagement']; // computed-live, never stored

function normalizePlatform(s: string | undefined): string {
  return normalizeLabel(s).replace(/\s*\/\s*/g, '/');
}

function resolvePlainColumns(headerRow: SheetRow): Record<string, string> {
  // Some brands repeat a label (RDL/BOH/EQQ/Dinto have "Post Date" twice
  // — a planned-date column and a mostly-unused actual-date one) — take
  // the leftmost occurrence by walking columns in sheet order.
  const byLabel = new Map<string, string>();
  for (const c of Object.keys(headerRow).sort(
    (a, b) => colToNum(a) - colToNum(b),
  )) {
    const v = headerRow[c];
    if (v) {
      const label = normalizeLabel(v);
      if (!byLabel.has(label)) byLabel.set(label, c);
    }
  }
  const resolved: Record<string, string> = {};
  for (const [field, candidates] of Object.entries(FIELD_LABELS)) {
    for (const cand of candidates) {
      if (byLabel.has(cand)) {
        resolved[field] = byLabel.get(cand)!;
        break;
      }
    }
  }
  return resolved;
}

interface ResultsBlock {
  is30d: boolean;
  metrics: Record<string, string>;
}

// Results blocks start where row0 says "Results..." and run until the
// next row0 label takes over.
function resolveResultsBlocks(
  headerRow0: SheetRow,
  headerRow1: SheetRow,
): ResultsBlock[] {
  const cols = [
    ...new Set([...Object.keys(headerRow0), ...Object.keys(headerRow1)]),
  ].sort((a, b) => colToNum(a) - colToNum(b));
  const blocks: ResultsBlock[] = [];
  let current: ResultsBlock | null = null;
  for (const c of cols) {
    const label0 = normalizeLabel(headerRow0[c]);
    if (label0.startsWith('results')) {
      current = {
        is30d:
          label0.includes('30 day') ||
          label0.includes('30d') ||
          label0.includes('30 days'),
        metrics: {},
      };
      blocks.push(current);
    } else if (label0 && current !== null) {
      current = null; // a real field column (e.g. the next "Ads") ends the block
    }

    if (current === null) continue;
    const metricLabel = normalizeLabel(headerRow1[c]);
    if (!metricLabel) continue;
    if (IGNORED_METRIC_LABELS.some((m) => metricLabel.includes(m))) continue;
    const field = Object.entries(METRIC_LABELS).find(([needle]) =>
      metricLabel.includes(needle),
    )?.[1];
    if (field) current.metrics[field] = c;
  }
  return blocks;
}

export function extractContentPostRows(
  brand: string,
  path: string,
  sheetName: string,
  reviewFormat: UnmappedFormatWarning[],
  reviewPlatform: UnmappedContentPlatformWarning[],
  rowIssues: RowIssueWarning[],
): ContentPostRow[] {
  const filename = path.split('/').pop()!;
  const sheets = listSheets(path);
  if (!sheets.includes(sheetName)) return [];

  const rows = readSheet(path, sheetName);
  if (rows.length < 2) return [];

  const cols = resolvePlainColumns(rows[0]);
  if (!('platform' in cols) || !('post_date' in cols)) return [];

  const blocks = resolveResultsBlocks(rows[0], rows[1]);
  const currentBlock = blocks.find((b) => !b.is30d) ?? null;
  const block30d = blocks.find((b) => b.is30d) ?? null;

  const campaignsFilled = cols.campaign
    ? forwardFillColumn(rows, cols.campaign, 2)
    : [];
  const datesFilled = forwardFillColumn(rows, cols.post_date, 2);

  const out: ContentPostRow[] = [];
  // Position within the same (post_date, platform) group, not the row's
  // absolute position in the sheet — used as source_row below, the
  // fallback identity re-import matches a not-yet-linked post against.
  // An absolute row number breaks on any row deleted/inserted earlier in
  // the whole file; scoping to (post_date, platform) narrows that by
  // orders of magnitude.
  const groupOccurrence = new Map<string, number>();

  for (let offset = 0; offset < rows.length - 2; offset++) {
    const i = offset + 2;
    const row = rows[i];
    // Some brands (Dinto) stack one block per month in the same sheet,
    // each starting with its own repeated header row — the real header
    // (row 0/1) only describes the first block. Recognize a repeat by its
    // Platform/Post Date cell literally being the column label, and skip
    // it like any other non-post row, not as a post with junk data.
    if (
      normalizeLabel(row[cols.platform]) === 'platform' ||
      normalizeLabel(row[cols.post_date]) === 'post date'
    ) {
      continue;
    }
    let status = (row[cols.status] ?? '').trim();
    if (status === '-') status = '';
    // A bare number in Status is a quantity from a summary block pasted under
    // the table (Dinto's "CONTENT SUMMARY ... ACTUAL (QTY) 33"), not a post.
    if (/^\d+$/.test(status)) continue;
    let postLink = (row[cols.post_link] ?? '').trim();
    if (postLink === '-') postLink = '';
    const contentNameRaw = (row[cols.content_name] ?? '').trim();
    const formatRawEarly = (row[cols.format] ?? '').trim();
    if (!status && !postLink && !contentNameRaw && !formatRawEarly) {
      // Nothing to identify the post by — an unused platform slot for a day
      // nothing was planned or posted there. Unless it carries results: a
      // row with numbers but no status/link/name/format is a lost post.
      const hasResults = [currentBlock, block30d].some(
        (b) =>
          b !== null &&
          Object.values(b.metrics).some((c) => {
            const v = cleanNumber(row[c]);
            return v !== null && v > 0;
          }),
      );
      if (hasResults) {
        rowIssues.push({
          brand,
          reason:
            'has results but no status, link, name or format, row not imported',
          value: datesFilled[offset] ?? '',
          source_file: filename,
          source_row: i,
        });
      }
      continue;
    }

    const dateRaw = datesFilled[offset] ?? null;
    if (dateRaw === null) {
      rowIssues.push({
        brand,
        reason: 'no post date, row not imported',
        value: contentNameRaw || postLink,
        source_file: filename,
        source_row: i,
      });
      continue;
    }
    let postDate: Date;
    try {
      postDate = excelSerialToDate(dateRaw);
    } catch {
      rowIssues.push({
        brand,
        reason: 'post date is not a date, row not imported',
        value: dateRaw,
        source_file: filename,
        source_row: i,
      });
      continue;
    }
    const postDateIso = postDate.toISOString().slice(0, 10);

    const platformRaw = (row[cols.platform] ?? '').trim();
    const platform = CONTENT_PLATFORM_MAP[normalizePlatform(platformRaw)];
    if (platform === undefined) {
      reviewPlatform.push({
        brand,
        raw_label: platformRaw,
        post_date: postDateIso,
        source_file: filename,
        source_row: i,
      });
      continue;
    }

    const formatRaw = formatRawEarly;
    const contentType = FORMAT_TO_CONTENT_TYPE[normalizeLabel(formatRaw)];
    if (contentType === undefined && formatRaw) {
      reviewFormat.push({
        brand,
        raw_format: formatRaw,
        post_date: postDateIso,
        source_file: filename,
        source_row: i,
      });
      // still emit the row — content_type just goes blank rather than
      // dropping a real, linked post over an unmapped Format.
    }

    const adsRaw = (row[cols.ads] ?? '').trim();
    const hasAds = adsRaw !== '' && adsRaw !== '-' && adsRaw !== '0';

    const groupKey = `${postDateIso} ${platform}`;
    const localSourceRow = groupOccurrence.get(groupKey) ?? 0;
    groupOccurrence.set(groupKey, localSourceRow + 1);

    const entry: ContentPostRow = {
      brand,
      post_date: postDateIso,
      campaign:
        offset < campaignsFilled.length
          ? (campaignsFilled[offset] ?? '').trim()
          : '',
      content_name: (row[cols.content_name] ?? '').trim(),
      content_type: contentType ?? '',
      content_pillar: (row[cols.content_pillar] ?? '').trim(),
      format: formatRaw,
      platform,
      post_link: postLink,
      status,
      remarks: (row[cols.remarks] ?? '').trim(),
      has_ads: hasAds,
      views: '',
      likes: '',
      comments: '',
      shares: '',
      saves: '',
      views_30d: '',
      likes_30d: '',
      comments_30d: '',
      shares_30d: '',
      saves_30d: '',
      source_file: filename,
      source_row: localSourceRow,
    };
    if (currentBlock) {
      for (const [field, c] of Object.entries(currentBlock.metrics)) {
        const v = cleanNumber(row[c]);
        if (v !== null) (entry as unknown as Record<string, number>)[field] = v;
      }
    }
    if (block30d) {
      for (const [field, c] of Object.entries(block30d.metrics)) {
        const v = cleanNumber(row[c]);
        if (v !== null)
          (entry as unknown as Record<string, number>)[`${field}_30d`] = v;
      }
    }

    out.push(entry);
  }

  return out;
}
