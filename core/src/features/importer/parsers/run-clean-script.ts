// Replaces python-runner.service.ts: instead of shelling out to one of
// importer/clean_*.py and parsing its JSON stdout, call the equivalent
// TS parser in-process. Each branch below reshapes that parser's
// (camelCase) return value into the exact snake_case keys
// importer.service.ts's switch(script) block already reads — the
// contract Python's own JSON output used to define — so that calling
// code didn't need to change at all.
import { listSheets } from './xlsx-reader.js';
import { extractCreators } from './creators-parser.js';
import {
  extractDailySalesRows,
  type UnmappedAdChannelWarning,
  type UnmappedDailySalesPlatformWarning,
} from './daily-sales-parser.js';
import { parseLiveSessions } from './live-sessions-parser.js';
import {
  extractContentPostRows,
  type UnmappedFormatWarning,
  type UnmappedContentPlatformWarning,
} from './content-posts-parser.js';
import { parseKolPerformance } from './kol-performance-parser.js';
import type { RowIssueWarning } from './row-issue.js';

export const CLEAN_SCRIPTS = [
  'clean_creators.py',
  'clean_daily_sales.py',
  'clean_live_sessions.py',
  'clean_content_posts.py',
  'clean_kol_performance.py',
] as const;

export type CleanScriptName = (typeof CLEAN_SCRIPTS)[number];

export function runCleanScript(
  script: CleanScriptName,
  filePath: string,
  brand: string,
  sheetMap: Record<string, string>,
): Record<string, unknown> {
  switch (script) {
    case 'clean_creators.py': {
      const { creators, warnings } = extractCreators(
        brand,
        filePath,
        sheetMap.creators,
      );
      return { creators, warnings };
    }
    case 'clean_daily_sales.py': {
      const reviewAdChannel: UnmappedAdChannelWarning[] = [];
      const reviewPlatform: UnmappedDailySalesPlatformWarning[] = [];
      const rowIssues: RowIssueWarning[] = [];
      const entries = extractDailySalesRows(
        brand,
        filePath,
        sheetMap.daily_sales,
        reviewAdChannel,
        reviewPlatform,
        rowIssues,
      );
      return {
        daily_sales_entries: entries,
        warnings: {
          unmapped_ad_channel: reviewAdChannel,
          unmapped_platform: reviewPlatform,
          row_issues: rowIssues,
        },
      };
    }
    case 'clean_live_sessions.py': {
      const result = parseLiveSessions(
        brand,
        filePath,
        sheetMap.live_official,
        sheetMap.live_affiliate_paid,
        sheetMap.live_affiliate_unpaid,
      );
      return {
        official_live_sessions: result.officialLiveSessions,
        affiliate_live_sessions: result.affiliateLiveSessions,
        warnings: {
          unmapped_platform: result.warnings.unmappedPlatform,
          avg_duration_unparsed: result.warnings.avgDurationUnparsed,
          date_swapped: result.warnings.dateSwapped,
          row_issues: result.warnings.rowIssues,
        },
      };
    }
    case 'clean_content_posts.py': {
      const reviewFormat: UnmappedFormatWarning[] = [];
      const reviewPlatform: UnmappedContentPlatformWarning[] = [];
      const rowIssues: RowIssueWarning[] = [];
      const rows = extractContentPostRows(
        brand,
        filePath,
        sheetMap.content_posts,
        reviewFormat,
        reviewPlatform,
        rowIssues,
      );
      return {
        content_posts: rows,
        warnings: {
          unmapped_format: reviewFormat,
          unmapped_platform: reviewPlatform,
          row_issues: rowIssues,
        },
      };
    }
    case 'clean_kol_performance.py': {
      const { entries, warnings } = parseKolPerformance(
        brand,
        filePath,
        sheetMap.kol_performance,
      );
      return {
        kol_performance_entries: entries,
        warnings: {
          unknown_round_status: warnings.unknownRoundStatus,
          row_issues: warnings.rowIssues,
        },
      };
    }
  }
}

export { listSheets };
