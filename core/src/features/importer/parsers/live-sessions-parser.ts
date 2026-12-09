// Ported from the removed importer/clean_live_sessions.py (see git
// history, commit 9e867d3, for its docstring on per-brand background:
// column-order variance, time-format variance, status inference
// heuristic, BOH's day/month swap bug). Deviations are called out inline.
import type { RowIssueWarning } from './row-issue.js';
import {
  listSheets,
  readSheet,
  normalizeLabel,
  cleanNumber,
  excelSerialToDate,
  forwardFillColumn,
  type SheetRow,
} from './xlsx-reader.js';

export interface LiveSessionRow {
  brand: string;
  entry_date: string;
  platform: string;
  campaign: string;
  start_time: string;
  end_time: string;
  mc_name: string;
  cost: number | '';
  status: string;
  revenue: number | '';
  viewers: number | '';
  avg_view_duration_sec: number | '';
  comment_rate: number | '';
  tap_through_rate: number | '';
  tap_through_rate_preview: number | '';
  order_rate: number | '';
  remarks: string;
  source_file: string;
  source_row: number;
}

export interface AffiliateLiveSessionRow extends LiveSessionRow {
  is_paid: boolean;
}

export interface UnmappedPlatformWarning {
  brand: string;
  raw_label: string;
  entry_date: string;
  source_file: string;
  source_row: number;
}

export interface DateSwappedWarning {
  brand: string;
  original_date: string;
  corrected_date: string;
  source_file: string;
  source_row: number;
}

export interface AvgDurationWarning {
  brand: string;
  entry_date: string;
  source_file: string;
  source_row: number;
  raw_value: string;
}

const FIELD_LABELS: Record<string, string[]> = {
  date: ['dd/mm/yy', 'date'],
  campaign: ['campaign', 'campaigns'],
  platform: ['platform', 'channel'],
  start_time: ['start time'],
  end_time: ['end time'],
  mc_name: ['mc'],
  cost: ['cost', 'total cost'],
  revenue: ['revenue'],
  viewers: ['view'],
  avg_duration: ['avg. viewing duration per view'],
  comment_rate: ['comment rate'],
  // Two "tap-through rate" columns exist side by side in every brand's
  // file: the plain one and "(via LIVE preview)", each stored on its own.
  tap_through_rate: ['tap-through rate'],
  tap_through_rate_preview: ['tap-through rate (via live preview)'],
  order_rate: ['order rate'],
  remarks: ['remarks', 'remark'],
  status: ['status'],
};

const PLATFORM_ALIASES: Record<string, string> = {
  shopee: 'shopee',
  lazada: 'lazada',
  tiktok: 'tiktok',
  tt: 'tiktok', // Dinto's abbreviation
  offline: 'offline',
  facebook: 'meta',
};

// 4 formats confirmed across real brand files (checked every brand's
// actual raw values, not guessed): RDL uses MM.SS or MM'SS ("00.48",
// "00'20"). BOH's own export writes plain seconds with a decimal and an
// 's' unit suffix ("46.48s"). Laka's is HH.MM.SS ("00.01.06"). Shugar's
// is M-m-S-s ("4m58s"). Colon as the MM.SS separator ("00:45") is NOT
// one of those confirmed formats — added on request to also accept it,
// same MM.SS meaning, since it's a plausible way someone could type a
// duration by hand even though no real brand file has done so yet.
const AVG_DURATION_MMSS_RE = /^(\d{1,2})['.:](\d{1,2})$/;
const AVG_DURATION_SEC_RE = /^(\d{1,3}(?:\.\d+)?)s$/;
const AVG_DURATION_HMS_RE = /^(\d{1,2})[.:](\d{1,2})[.:](\d{1,2})$/;
const AVG_DURATION_MS_RE = /^(\d{1,3})m(\d{1,2})s$/;

function resolveColumns(headerRow: SheetRow): Record<string, string> {
  const byLabel = new Map<string, string>();
  for (const [col, v] of Object.entries(headerRow)) {
    if (v) byLabel.set(normalizeLabel(v), col);
  }
  const resolved: Record<string, string> = {};
  for (const [field, candidates] of Object.entries(FIELD_LABELS)) {
    for (const cand of candidates) {
      if (byLabel.has(cand)) {
        resolved[field] = byLabel.get(cand)!;
        break;
      }
      const hit = [...byLabel.entries()].find(([label]) =>
        label.includes(cand),
      );
      if (hit) {
        resolved[field] = hit[1];
        break;
      }
    }
  }
  // "tap-through rate" also substring-matches the preview column — if the
  // sheet has no plain one, leave it unset rather than reading it twice.
  if (resolved.tap_through_rate === resolved.tap_through_rate_preview) {
    delete resolved.tap_through_rate;
  }
  return resolved;
}

// 'HH:MM' text in some brands, an Excel fractional-day serial (0.5 ==
// 12:00) in others (BOH), or plain hour[.minute] notation (Laka, e.g.
// "9" == 9:00, "14.3" == 14:30 — a true fractional-day serial is always
// < 1, so >= 1 unambiguously means this format instead).
function parseTime(value: string | undefined): string | null {
  if (value === undefined) return null;
  const s = value.trim();
  if (!s || s === '-') return null;
  if (s.includes(':')) {
    const [h, m] = s.split(':');
    // Number('') is 0, not NaN — Python's int('') raises ValueError, so
    // an empty/whitespace-only hour or minute (e.g. ":30") must fail here
    // too.
    if (!h?.trim() || !m?.trim()) return null;
    const hi = Number(h);
    const mi = Number(m);
    if (!Number.isInteger(hi) || !Number.isInteger(mi)) return null;
    return `${String(hi).padStart(2, '0')}:${String(mi).padStart(2, '0')}`;
  }
  const frac = Number(s);
  if (Number.isNaN(frac)) return null;
  if (frac < 1) {
    const totalMinutes = Math.round(frac * 24 * 60);
    const h = Math.floor(totalMinutes / 60) % 24;
    const m = totalMinutes % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }
  const dotIdx = s.indexOf('.');
  const hourStr = dotIdx === -1 ? s : s.slice(0, dotIdx);
  const minStr = dotIdx === -1 ? '' : s.slice(dotIdx + 1);
  // Number('') is 0, not NaN — Python's int('') raises ValueError, so a
  // leading-dot value (e.g. ".5", hourStr === '') must fail here too.
  if (!hourStr.trim()) return null;
  const hour = Number(hourStr);
  if (!Number.isInteger(hour)) return null;
  let minute: number;
  if (minStr.length >= 2) {
    minute = Number(minStr);
  } else if (minStr) {
    minute = Number(minStr) * 10;
  } else {
    minute = 0;
  }
  if (!Number.isInteger(minute)) return null;
  if (hour > 23 || minute > 59) return null;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

// '00.48' / "00'20" -> MM.SS -> seconds (RDL). '46.48s' -> seconds (BOH).
// '00.01.06' -> H.M.S (Laka). '4m58s' -> M.S (Shugar). Flags anything
// that doesn't match rather than guessing.
function parseAvgDurationSec(
  value: string | undefined,
  reviewRows: AvgDurationWarning[],
  context: Omit<AvgDurationWarning, 'raw_value'>,
): number | null {
  if (value === undefined) return null;
  const s = value.trim();
  if (!s || s === '-') return null;

  let m = AVG_DURATION_HMS_RE.exec(s);
  if (m) return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);

  m = AVG_DURATION_MS_RE.exec(s);
  if (m) return Number(m[1]) * 60 + Number(m[2]);

  m = AVG_DURATION_SEC_RE.exec(s);
  if (m) return Math.round(Number(m[1]));

  m = AVG_DURATION_MMSS_RE.exec(s);
  if (m) return Number(m[1]) * 60 + Number(m[2]);

  reviewRows.push({ ...context, raw_value: s });
  return null;
}

// Free text almost always (e.g. "BAU", "DDAY") — but a campaign literally
// named "8.8" (a sale day, same idea as "9.9"/"11.11") can get typed as a
// *number* into the cell instead of text, which Excel then serializes at
// full float precision ("8.8000000000000007"). Round-trip through
// Number+round to strip that noise; text campaign names fail the Number()
// conversion and pass through as-is.
function cleanCampaignText(v: string | undefined): string {
  const s = (v ?? '').trim();
  if (!s) return s;
  const f = Number(s);
  if (Number.isNaN(f)) return s;
  return String(Math.round(f * 1e6) / 1e6);
}

export function extractLiveSessionSheet(
  brand: string,
  path: string,
  sheetName: string,
  reviewPlatform: UnmappedPlatformWarning[],
  reviewDuration: AvgDurationWarning[],
  dateSwapped: DateSwappedWarning[],
  rowIssues: RowIssueWarning[],
): LiveSessionRow[] {
  const filename = path.split('/').pop()!;
  const sheets = listSheets(path);
  if (!sheets.includes(sheetName)) return [];

  // The header is normally row 0, but a brand can put a note/link above
  // it (Celimax's sheet: a SharePoint link row, then the table) — take the
  // first of the top rows that actually has a date column.
  let all = readSheet(path, sheetName);
  const headerAt = all
    .slice(0, 5)
    .findIndex((r) => 'date' in resolveColumns(r));
  // The duration column may hold Excel times ("1:42"); read it as the text
  // Excel shows rather than a day-fraction — only that column, so other
  // numeric cells (cost, rates) stay numbers.
  const durationCol = resolveColumns(
    all[Math.max(headerAt, 0)] ?? {},
  ).avg_duration;
  if (durationCol) {
    all = readSheet(path, sheetName, undefined, new Set([durationCol]));
  }
  const rows = all.slice(Math.max(headerAt, 0));
  if (rows.length < 2) return [];

  const cols = resolveColumns(rows[0]);
  if (!('date' in cols)) {
    // CLM's "official" sheet really is just a SharePoint link with no
    // table at all — this is the expected way that shows up, not a bug.
    return [];
  }
  // Dinto's Official Live Report has real data but no Platform column at
  // all (unlike RDL/BOH/Shugar) — those rows import with platform =
  // "unknown" instead of being silently dropped.
  const hasPlatformCol = 'platform' in cols;

  const datesFilled = forwardFillColumn(rows, cols.date, 1);
  // "campaign" is a merged cell spanning several rows on some brands
  // (real value on the first row of a batch, blank on the rest); RDL
  // repeats the value on every row instead, so forward-filling here is a
  // no-op for brands that don't need it — safe either way.
  const campaignsFilled = cols.campaign
    ? forwardFillColumn(rows, cols.campaign, 1)
    : [];

  // A day/month typed the wrong way round ("8/1" for 1 Aug) is a real serial
  // for the wrong date. Only a real serial with a day <= 12 can be one; swap
  // it when the swapped date is closer than the original to BOTH the sheet's
  // median date and its neighbour (the previous row's final date, or the
  // next unambiguous date at the start of the sheet) — two independent
  // signals, so a genuine date is left alone. No brand name involved.
  const origDates = datesFilled.map((raw) => {
    if (raw === null) return null;
    try {
      return excelSerialToDate(raw);
    } catch {
      return null; // not a date — a stray label row
    }
  });
  const couldBeSwapped = (o: number): boolean => {
    const d = origDates[o];
    return (
      d !== null &&
      !Number.isNaN(Number(datesFilled[o])) &&
      d.getUTCDate() <= 12 &&
      d.getUTCDate() !== d.getUTCMonth() + 1
    );
  };
  const knownMs = origDates
    .filter((d): d is Date => d !== null)
    .map((d) => d.getTime())
    .sort((a, b) => a - b);
  const medianMs = knownMs[Math.floor(knownMs.length / 2)];
  const nextSureMs: (number | undefined)[] = [];
  let ahead: number | undefined;
  for (let o = origDates.length - 1; o >= 0; o--) {
    const d = origDates[o];
    if (d !== null && !couldBeSwapped(o)) ahead = d.getTime();
    nextSureMs[o] = ahead;
  }
  let prevMs: number | undefined;

  const out: LiveSessionRow[] = [];
  for (let offset = 0; offset < rows.length - 1; offset++) {
    const i = offset + 1;
    const row = rows[i];
    const entryDateRaw = datesFilled[offset];
    if (entryDateRaw === null) continue;

    let entryDate: Date;
    try {
      entryDate = excelSerialToDate(entryDateRaw);
    } catch {
      // A stray label row stays silent; a row that carries numbers but has
      // a date we can't read is a lost session.
      const hasNumbers = [cols.revenue, cols.viewers, cols.cost].some(
        (c) => c !== undefined && cleanNumber(row[c]) !== null,
      );
      if (hasNumbers) {
        rowIssues.push({
          brand,
          reason: 'date is not a date, row not imported',
          value: entryDateRaw,
          source_file: filename,
          source_row: i,
        });
      }
      continue;
    }

    if (couldBeSwapped(offset)) {
      const swapped = new Date(
        Date.UTC(
          entryDate.getUTCFullYear(),
          entryDate.getUTCDate() - 1,
          entryDate.getUTCMonth() + 1,
        ),
      );
      const ref = prevMs ?? nextSureMs[offset] ?? medianMs;
      const closer = (to: number) =>
        Math.abs(swapped.getTime() - to) < Math.abs(entryDate.getTime() - to);
      if (closer(ref) && closer(medianMs)) {
        dateSwapped.push({
          brand,
          original_date: entryDate.toISOString().slice(0, 10),
          corrected_date: swapped.toISOString().slice(0, 10),
          source_file: filename,
          source_row: i,
        });
        entryDate = swapped;
      }
    }
    prevMs = entryDate.getTime();
    const entryDateIso = entryDate.toISOString().slice(0, 10);

    const revenue = cols.revenue ? cleanNumber(row[cols.revenue]) : null;
    let remarks = (row[cols.remarks] ?? '').trim();
    if (remarks === '-') remarks = '';

    const statusRaw = ((cols.status ? row[cols.status] : undefined) ?? '')
      .trim()
      .toLowerCase();
    let status: string;
    if (statusRaw === 'done' || statusRaw === 'completed') {
      status = 'completed';
    } else if (revenue !== null) {
      status = 'completed';
    } else if (remarks) {
      status = 'cancelled';
    } else {
      status = 'scheduled'; // slot booked, no result logged yet
    }

    let platform: string | null;
    let platformRaw = '';
    if (!hasPlatformCol) {
      platform = 'unknown';
    } else {
      platformRaw = (row[cols.platform] ?? '').trim();
      platform = PLATFORM_ALIASES[platformRaw.toLowerCase()] ?? null;
    }
    if (platform === null) {
      // Only flagged once we know the row has real revenue/remarks — an
      // unmapped platform on an otherwise-empty scheduling row isn't
      // worth a human's time.
      if (['', '-'].includes(platformRaw) && revenue === null && !remarks) {
        continue;
      }
      reviewPlatform.push({
        brand,
        raw_label: platformRaw,
        entry_date: entryDateIso,
        source_file: filename,
        source_row: i,
      });
      continue;
    }

    const avgDuration = parseAvgDurationSec(
      cols.avg_duration ? row[cols.avg_duration] : undefined,
      reviewDuration,
      { brand, entry_date: entryDateIso, source_file: filename, source_row: i },
    );

    out.push({
      brand,
      entry_date: entryDateIso,
      platform,
      campaign: cleanCampaignText(campaignsFilled[offset] ?? undefined),
      start_time:
        parseTime(cols.start_time ? row[cols.start_time] : undefined) ?? '',
      end_time: parseTime(cols.end_time ? row[cols.end_time] : undefined) ?? '',
      mc_name: (cols.mc_name ? row[cols.mc_name] : undefined)?.trim() ?? '',
      cost: (cols.cost ? cleanNumber(row[cols.cost]) : null) ?? '',
      status,
      revenue: revenue ?? '',
      viewers: (cols.viewers ? cleanNumber(row[cols.viewers]) : null) ?? '',
      avg_view_duration_sec: avgDuration ?? '',
      comment_rate:
        (cols.comment_rate ? cleanNumber(row[cols.comment_rate]) : null) ?? '',
      tap_through_rate:
        (cols.tap_through_rate
          ? cleanNumber(row[cols.tap_through_rate])
          : null) ?? '',
      tap_through_rate_preview:
        (cols.tap_through_rate_preview
          ? cleanNumber(row[cols.tap_through_rate_preview])
          : null) ?? '',
      order_rate:
        (cols.order_rate ? cleanNumber(row[cols.order_rate]) : null) ?? '',
      remarks,
      source_file: filename,
      source_row: i,
    });
  }

  return out;
}

export interface ParseLiveSessionsResult {
  officialLiveSessions: LiveSessionRow[] | null;
  affiliateLiveSessions: AffiliateLiveSessionRow[] | null;
  warnings: {
    unmappedPlatform: UnmappedPlatformWarning[];
    avgDurationUnparsed: AvgDurationWarning[];
    dateSwapped: DateSwappedWarning[];
    rowIssues: RowIssueWarning[];
  };
}

// Mirrors run_single_file(): officialSheet/paidSheet/unpaidSheet, each
// omitted entirely (undefined) means "not resolved yet for this brand,
// don't attempt" — matches importer.service.ts's resolvedSheetMap gating
// (see its `if (singleKey && !(singleKey in resolvedSheetMap)) continue`
// for official, and the live_affiliate_paid/unpaid OR-check for
// affiliate), so this function assumes the caller already did that gate
// and only passes sheet names it actually wants attempted.
export function parseLiveSessions(
  brand: string,
  path: string,
  officialSheet: string | undefined,
  paidSheet: string | undefined,
  unpaidSheet: string | undefined,
): ParseLiveSessionsResult {
  const reviewPlatform: UnmappedPlatformWarning[] = [];
  const reviewDuration: AvgDurationWarning[] = [];
  const dateSwapped: DateSwappedWarning[] = [];
  const rowIssues: RowIssueWarning[] = [];

  const officialLiveSessions = officialSheet
    ? extractLiveSessionSheet(
        brand,
        path,
        officialSheet,
        reviewPlatform,
        reviewDuration,
        dateSwapped,
        rowIssues,
      )
    : null;

  let affiliateLiveSessions: AffiliateLiveSessionRow[] | null = null;
  for (const [sheet, isPaid] of [
    [paidSheet, true],
    [unpaidSheet, false],
  ] as const) {
    if (!sheet) continue;
    if (affiliateLiveSessions === null) affiliateLiveSessions = [];
    const rows = extractLiveSessionSheet(
      brand,
      path,
      sheet,
      reviewPlatform,
      reviewDuration,
      dateSwapped,
      rowIssues,
    );
    affiliateLiveSessions.push(...rows.map((r) => ({ ...r, is_paid: isPaid })));
  }

  return {
    officialLiveSessions,
    affiliateLiveSessions,
    warnings: {
      unmappedPlatform: reviewPlatform,
      avgDurationUnparsed: reviewDuration,
      dateSwapped,
      rowIssues,
    },
  };
}
