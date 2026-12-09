import { Injectable, Logger } from '@nestjs/common';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import type { ZodType } from 'zod';
import {
  CLEAN_SCRIPTS,
  runCleanScript,
  listSheets,
  type CleanScriptName,
} from './parsers/run-clean-script.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { detectBrand } from './brand-detect.util.js';
import { csvToXlsx } from './parsers/csv-to-xlsx.js';
import { CreatorsUpsertService } from './creators-upsert.service.js';
import { DailySalesUpsertService } from './daily-sales-upsert.service.js';
import { LiveSessionsUpsertService } from './live-sessions-upsert.service.js';
import { ContentPostsUpsertService } from './content-posts-upsert.service.js';
import { KolPerformanceUpsertService } from './kol-performance-upsert.service.js';
import { creatorKey } from './upsert-helpers.js';
import type { UpsertSummary, UpsertResult } from './upsert-helpers.js';
import {
  CreatorRowSchema,
  DailySalesEntryRowSchema,
  LiveSessionRowSchema,
  AffiliateLiveSessionRowSchema,
  ContentPostRowSchema,
  KolPerformanceEntryRowSchema,
} from './clean-script-schemas.js';

const SAMPLE_ROWS_PER_TABLE = 5;

// The 6 tables an upload can touch, keyed exactly as `FileImportResult.results`
// already was before this type existed — kept as one source of truth so the
// commit endpoint's `decisions` validation (see importer.controller.ts) can't
// silently drift from what ImporterService actually produces.
export const TABLE_KEYS = [
  'creators',
  'dailySalesEntries',
  'officialLiveSessions',
  'affiliateLiveSessions',
  'contentPosts',
  'kolPerformanceEntries',
] as const;
export type TableKey = (typeof TABLE_KEYS)[number];

// One entry per sheet a brand needs to identify — a finer space than
// TableKey (live sessions splits into 3: one parser call, but affiliate's
// paid/unpaid sheets combine into the single affiliateLiveSessions
// table). Matches Brand.sheetMap's keys 1:1 (see brands.schema.prisma) and
// the sheetMap passed to runCleanScript().
export const SHEET_MAP_KEYS = [
  'daily_sales',
  'content_posts',
  'creators',
  'kol_performance',
  'live_official',
  'live_affiliate_paid',
  'live_affiliate_unpaid',
] as const;
export type SheetMapKey = (typeof SHEET_MAP_KEYS)[number];
// Value is a real sheet name in this brand's workbook, or the literal
// "not_used" meaning this brand has no data for that key at all. Extra
// keys beyond SHEET_MAP_KEYS are allowed (e.g. Laka's
// kol_performance_focus_affi) purely so their sheet name counts as
// "known" — see the seed migration's comment.
export type SheetMap = Partial<Record<string, string>>;

const SINGLE_KEY_SCRIPTS: Partial<Record<CleanScriptName, SheetMapKey>> = {
  'clean_daily_sales.py': 'daily_sales',
  'clean_content_posts.py': 'content_posts',
  'clean_creators.py': 'creators',
  'clean_kol_performance.py': 'kol_performance',
};
const LIVE_SESSION_KEYS: SheetMapKey[] = [
  'live_official',
  'live_affiliate_paid',
  'live_affiliate_unpaid',
];

// Validates one parser table's rows against its real shape (see
// clean-script-schemas.ts) before anything downstream touches them —
// catches a parser-side field rename/add/removal here, loudly, instead of
// it silently vanishing through an untyped JSON.parse() + `as never` cast.
function validateRows<T>(
  schema: ZodType<T>,
  rows: unknown,
  label: string,
): T[] {
  const result = schema.array().safeParse(rows ?? []);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `${i.path.join('.') || '(row)'}: ${i.message}`)
      .join('; ');
    throw new Error(
      `${label} output no longer matches its expected shape — ${issues}`,
    );
  }
  return result.data;
}

// One table's result for one file, shared by both /import/preview and
// /import/commit (preview just never has `deleted` set, since dryRun never
// writes). `deletionCandidates`/`scope` are null when this table doesn't
// participate in delete-reconciliation (creators) or had zero rows this
// upload — see UpsertResult's own doc comment.
export interface TableResult extends UpsertSummary {
  scope: { from: string; to: string } | null;
  deletionCandidates: { id: string; summary: Record<string, unknown> }[] | null;
  // Only present on a real (non-dryRun) commit where the caller confirmed
  // this table's upload was complete for `scope` — how many of
  // `deletionCandidates` actually got soft-deleted.
  deleted?: number;
}

export interface FileImportResult {
  filename: string;
  brand: string | null;
  error: string | null;
  results: Partial<Record<TableKey, TableResult>>;
  // First few parsed rows per table, straight from the parser output
  // (before upsert) — lets the upload UI show what was actually read out
  // of the sheet, not just counts.
  samples: Partial<Record<TableKey, unknown[]>>;
  warnings: Record<string, unknown>;
  // This file's actual sheet names — lets the frontend build a picker
  // for unresolvedSheetMapKeys without a separate round-trip.
  sheetNames: string[];
  // Sheet-map keys this brand has no resolved sheet for yet (missing
  // entirely, or the previously-mapped name isn't in this file anymore —
  // same "ask a human" outcome either way). A key here has NO entry in
  // `results` this run — not "zero rows", genuinely not attempted.
  // Absent/empty once every key is resolved or explicitly not_used.
  unresolvedSheetMapKeys: SheetMapKey[];
  // The sheet each key reads from on THIS run — a real sheet name in this
  // file, or "not_used" — after layering this request's overrides over the
  // brand's saved map. A key with no entry is unresolved. Lets the upload
  // screen always show which sheet feeds each table (and let the user
  // change it) instead of only asking when a key is unresolved.
  sheetMap: Partial<Record<SheetMapKey, string>>;
  // Sheet names THIS file has that aren't accounted for by any value in
  // this brand's sheetMap (not counting "not_used", which has no name to
  // match against). Catches the case unresolvedSheetMapKeys can't: a key
  // marked not_used forever, where the brand later starts producing real
  // data under a sheet nobody's ever seen — that sheet shows up here even
  // though no *key* is technically unresolved, so it doesn't silently
  // stay invisible. Informational only, never blocks/errors — some real
  // brand files already have a sheet outside the 7 tracked tables (e.g. a
  // "Monthly Report" rollup tab), so this can be non-empty for a known
  // brand too; the frontend decides whether it's worth surfacing.
  unknownSheets: string[];
  // True when neither the filename nor any sheet name carried a
  // recognizable alias for any known Brand — a real limitation (no
  // signal, nothing to guess from), not a bug. The frontend should offer
  // a manual brand picker (GET /brands) and re-preview with
  // ImportFileOptions.brandOverride rather than dead-ending on `error`.
  brandNotDetected: boolean;
}

// What the client sends to /import/commit alongside the (re-submitted)
// files, one entry per file in the same order — see importer.controller.ts
// for the desync guard (filename/length must match `files` exactly, since
// there's no server-side session tying a commit back to the preview that
// produced it).
export interface FileDecisions {
  filename: string;
  confirmedFull: Partial<Record<TableKey, boolean>>;
}

// Human-supplied sheet-name resolutions for one file, one request only —
// same "must line up with `files` by filename" contract as FileDecisions,
// enforced by importer.controller.ts's desync guard.
export interface FileSheetOverrides {
  filename: string;
  sheetOverrides: SheetMap;
}

// Same "line up with `files` by filename" contract, for the manual brand
// picker (Phase 4 — see ImportFileOptions.brandOverride).
export interface FileBrandOverride {
  filename: string;
  brand: string;
}

interface ImportFileOptions {
  // Preview mode: matching still runs for real, nothing is ever written.
  dryRun: boolean;
  // Per-table "this upload is the complete data for the detected scope" —
  // only consulted when dryRun is false. A table absent from this map (or
  // this map being entirely absent) is always treated as "partial, don't
  // delete" — never inferred true.
  confirmedFull?: Partial<Record<TableKey, boolean>>;
  // Required whenever any confirmedFull entry could actually trigger a
  // soft-delete (updatedBy on the write) — absent for preview.
  userId?: string;
  // Human-supplied sheet-name resolutions for THIS request only — layered
  // on top of Brand.sheetMap (request wins per key). Persisted back to
  // the DB on a real (non-dryRun) commit, once confirmed valid for this
  // file — see importFile's own persistence step.
  sheetOverrides?: SheetMap;
  // Human-picked brand code, used only when detectBrand() found nothing
  // (see brandNotDetected) — validated against real Brand rows before
  // use, same as an auto-detected brand would be.
  brandOverride?: string;
}

@Injectable()
export class ImporterService {
  private readonly logger = new Logger(ImporterService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly creatorsUpsert: CreatorsUpsertService,
    private readonly dailySalesUpsert: DailySalesUpsertService,
    private readonly liveSessionsUpsert: LiveSessionsUpsertService,
    private readonly contentPostsUpsert: ContentPostsUpsertService,
    private readonly kolPerformanceUpsert: KolPerformanceUpsertService,
  ) {}

  // Turns one table's raw UpsertResult into the client-facing TableResult:
  // always computes (and reports) deletion candidates when this table has
  // a scope, and — only for a real commit with this table's confirmedFull
  // set — actually soft-deletes them. Preview and commit share this exact
  // path so they can never disagree about what "missing" means; the only
  // difference is whether options.dryRun blocks the write.
  private async reconcile(
    table: TableKey,
    brand: string,
    upsertResult: UpsertResult,
    options: ImportFileOptions,
  ): Promise<TableResult> {
    const { seenIds, scope, ...summary } = upsertResult;
    const result: TableResult = {
      ...summary,
      scope: scope
        ? {
            from: scope.from.toISOString().slice(0, 10),
            to: scope.to.toISOString().slice(0, 10),
          }
        : null,
      deletionCandidates: null,
    };
    if (!scope) return result;

    const finder = this.deletionFinder(table);
    if (!finder) return result; // creators — not date-scoped, see CreatorsUpsertService

    const candidates = await finder(brand, scope, seenIds);
    result.deletionCandidates = candidates;

    if (!options.dryRun && options.confirmedFull?.[table] && options.userId) {
      const softDelete = this.softDeleter(table);
      if (softDelete) {
        result.deleted = await softDelete(
          candidates.map((c) => c.id),
          options.userId,
        );
      }
    }
    return result;
  }

  private deletionFinder(table: TableKey) {
    switch (table) {
      case 'dailySalesEntries':
        return this.dailySalesUpsert.findDailySalesDeletionCandidates.bind(
          this.dailySalesUpsert,
        );
      case 'officialLiveSessions':
        return this.liveSessionsUpsert.findOfficialLiveDeletionCandidates.bind(
          this.liveSessionsUpsert,
        );
      case 'affiliateLiveSessions':
        return this.liveSessionsUpsert.findAffiliateLiveDeletionCandidates.bind(
          this.liveSessionsUpsert,
        );
      case 'contentPosts':
        return this.contentPostsUpsert.findContentPostDeletionCandidates.bind(
          this.contentPostsUpsert,
        );
      case 'kolPerformanceEntries':
        return this.kolPerformanceUpsert.findKolPerformanceDeletionCandidates.bind(
          this.kolPerformanceUpsert,
        );
      case 'creators':
        return null;
    }
  }

  private softDeleter(table: TableKey) {
    switch (table) {
      case 'dailySalesEntries':
        return this.dailySalesUpsert.softDeleteDailySales.bind(
          this.dailySalesUpsert,
        );
      case 'officialLiveSessions':
        return this.liveSessionsUpsert.softDeleteOfficialLive.bind(
          this.liveSessionsUpsert,
        );
      case 'affiliateLiveSessions':
        return this.liveSessionsUpsert.softDeleteAffiliateLive.bind(
          this.liveSessionsUpsert,
        );
      case 'contentPosts':
        return this.contentPostsUpsert.softDeleteContentPosts.bind(
          this.contentPostsUpsert,
        );
      case 'kolPerformanceEntries':
        return this.kolPerformanceUpsert.softDeleteKolPerformance.bind(
          this.kolPerformanceUpsert,
        );
      case 'creators':
        return null;
    }
  }

  // Runs all 5 parsers (CLEAN_SCRIPTS, via runCleanScript) against ONE
  // uploaded file (each reads the sheet(s) it needs out of the same
  // workbook, per the resolved sheet map) and upserts whatever each one
  // found. Run sequentially, not in parallel: the creators parser's rows
  // have to land in `creators`/`creator_brand_campaigns` before the
  // kol_performance upsert can resolve a creator_id against them, and
  // CLEAN_SCRIPTS is already ordered for that dependency.
  async importFile(
    tempFilePath: string,
    originalFilename: string,
    options: ImportFileOptions,
  ): Promise<FileImportResult> {
    const result: FileImportResult = {
      filename: originalFilename,
      brand: null,
      error: null,
      results: {},
      samples: {},
      warnings: {},
      sheetNames: [],
      unresolvedSheetMapKeys: [],
      sheetMap: {},
      unknownSheets: [],
      brandNotDetected: false,
    };

    // Brand is resolved once here, DB-backed via Brand.aliases, and passed
    // to every parser — so a new brand can be recognized by adding aliases
    // to its Brand row, without a code change.
    const brands = await this.prisma.brand.findMany({
      where: { isArchived: false },
      select: { code: true, aliases: true },
    });
    const sheetNames = listSheets(tempFilePath);
    result.sheetNames = sheetNames;
    const detected = detectBrand(originalFilename, sheetNames, brands);
    // A brandOverride only ever gets used once detection has genuinely
    // failed — it's not a way to override a brand detectBrand() already
    // resolved. Validated against the same real, non-archived brand list
    // used for detection, so a stale/typo'd code still fails cleanly.
    const brand =
      detected ??
      (options.brandOverride &&
      brands.some((b) => b.code === options.brandOverride)
        ? options.brandOverride
        : null);
    if (!brand) {
      result.brandNotDetected = true;
      result.error =
        `Couldn't tell which brand '${originalFilename}' belongs to from its ` +
        'filename or sheet names. Keep the brand name/code in the filename ' +
        "(e.g. '[RDL] ...xlsx', '(Celimax) ...xlsx'), or pick the brand manually.";
      this.logger.warn(`${originalFilename}: brand_not_detected`);
      return result;
    }
    result.brand = brand;

    // Sheet-driven resolution (see brands.schema.prisma's sheetMap field
    // comment): persisted Brand.sheetMap layered with this request's
    // one-off overrides, then checked against what's ACTUALLY in this
    // file — a persisted name that's gone missing (renamed mid-flight)
    // is treated exactly like never having been mapped, not silently
    // trusted. Only "resolved" keys (real name, present in this file) are
    // ever passed to the parsers; "not_used" and "unresolved" both mean "don't
    // attempt", the only difference being whether a human needs to look.
    const brandRow = await this.prisma.brand.findUnique({
      where: { code: brand },
      select: { sheetMap: true },
    });
    const effectiveMap: SheetMap = {
      ...((brandRow?.sheetMap as SheetMap | null) ?? {}),
      ...options.sheetOverrides,
    };
    const resolvedSheetMap: Record<string, string> = {};
    for (const key of SHEET_MAP_KEYS) {
      const value = effectiveMap[key];
      if (value === 'not_used') {
        result.sheetMap[key] = 'not_used';
        continue;
      }
      if (value && sheetNames.includes(value)) {
        resolvedSheetMap[key] = value;
        result.sheetMap[key] = value;
      } else {
        result.unresolvedSheetMapKeys.push(key);
      }
    }
    // Every real (non-not_used) name anywhere in effectiveMap — including
    // extra keys like Laka's kol_performance_focus_affi — counts as
    // "known". Anything in this file not among them is surfaced so a
    // not_used key that quietly starts having real data doesn't go
    // unnoticed forever (see unknownSheets' own doc comment).
    const knownNames = new Set(
      Object.values(effectiveMap).filter(
        (v): v is string => !!v && v !== 'not_used',
      ),
    );
    result.unknownSheets = sheetNames.filter((n) => !knownNames.has(n));

    // Persist this request's confirmed choices — only ones actually
    // usable this run (a real name found in the file, or an explicit
    // not_used), never a stale/bogus override — so the human doesn't
    // have to re-map the same brand again next time. Preview never
    // writes; a confirmed choice only sticks once committed for real.
    if (!options.dryRun && options.sheetOverrides) {
      const confirmed: Record<string, string> = {};
      for (const [key, value] of Object.entries(options.sheetOverrides)) {
        if (value === 'not_used' || (value && sheetNames.includes(value))) {
          confirmed[key] = value;
        }
      }
      if (Object.keys(confirmed).length > 0) {
        const merged = {
          ...((brandRow?.sheetMap as SheetMap | null) ?? {}),
          ...confirmed,
        };
        await this.prisma.brand.update({
          where: { code: brand },
          data: { sheetMap: merged },
        });
      }
    }

    // Preview only: creators this upload would create, for the KOL step below.
    const pendingCreators = new Set<string>();

    for (const script of CLEAN_SCRIPTS) {
      const singleKey = SINGLE_KEY_SCRIPTS[script];
      if (singleKey && !(singleKey in resolvedSheetMap)) {
        // Not resolved (unresolved) or intentionally not_used — either
        // way, nothing to attempt this run. No entry in result.results
        // for this table; unresolvedSheetMapKeys above already says why.
        continue;
      }
      if (
        script === 'clean_live_sessions.py' &&
        !LIVE_SESSION_KEYS.some((k) => k in resolvedSheetMap)
      ) {
        continue; // none of official/paid/unpaid resolved — same as above
      }

      try {
        const output = runCleanScript(
          script,
          tempFilePath,
          brand,
          resolvedSheetMap,
        );

        if (output.warnings)
          Object.assign(result.warnings, { [script]: output.warnings });

        switch (script) {
          case 'clean_creators.py': {
            const rows = validateRows(
              CreatorRowSchema,
              output.creators,
              'clean_creators.py',
            );
            result.samples.creators = rows.slice(0, SAMPLE_ROWS_PER_TABLE);
            for (const r of rows)
              pendingCreators.add(creatorKey(r.account_name, r.platform));
            const upsertResult = await this.creatorsUpsert.upsertCreators(
              brand,
              rows,
              { dryRun: options.dryRun, userId: options.userId },
            );
            result.results.creators = await this.reconcile(
              'creators',
              brand,
              upsertResult,
              options,
            );
            break;
          }
          case 'clean_daily_sales.py': {
            const rows = validateRows(
              DailySalesEntryRowSchema,
              output.daily_sales_entries,
              'clean_daily_sales.py',
            );
            result.samples.dailySalesEntries = rows.slice(
              0,
              SAMPLE_ROWS_PER_TABLE,
            );
            const upsertResult = await this.dailySalesUpsert.upsertDailySales(
              brand,
              rows,
              { dryRun: options.dryRun, userId: options.userId },
            );
            result.results.dailySalesEntries = await this.reconcile(
              'dailySalesEntries',
              brand,
              upsertResult,
              options,
            );
            break;
          }
          case 'clean_live_sessions.py': {
            // Only process the arm(s) this call actually resolved a
            // sheet for — 'live_official' in resolvedSheetMap already
            // told us before running the parser whether official was
            // attempted; not asking the parser's null-ness to redecide it.
            if ('live_official' in resolvedSheetMap) {
              const officialRows = validateRows(
                LiveSessionRowSchema,
                output.official_live_sessions,
                'clean_live_sessions.py official_live_sessions',
              );
              result.samples.officialLiveSessions = officialRows.slice(
                0,
                SAMPLE_ROWS_PER_TABLE,
              );
              const officialResult =
                await this.liveSessionsUpsert.upsertOfficialLive(
                  brand,
                  officialRows,
                  { dryRun: options.dryRun, userId: options.userId },
                );
              result.results.officialLiveSessions = await this.reconcile(
                'officialLiveSessions',
                brand,
                officialResult,
                options,
              );
            }
            if (
              'live_affiliate_paid' in resolvedSheetMap ||
              'live_affiliate_unpaid' in resolvedSheetMap
            ) {
              const affiliateRows = validateRows(
                AffiliateLiveSessionRowSchema,
                output.affiliate_live_sessions,
                'clean_live_sessions.py affiliate_live_sessions',
              );
              result.samples.affiliateLiveSessions = affiliateRows.slice(
                0,
                SAMPLE_ROWS_PER_TABLE,
              );
              const affiliateResult =
                await this.liveSessionsUpsert.upsertAffiliateLive(
                  brand,
                  affiliateRows,
                  { dryRun: options.dryRun, userId: options.userId },
                );
              result.results.affiliateLiveSessions = await this.reconcile(
                'affiliateLiveSessions',
                brand,
                affiliateResult,
                options,
              );
            }
            break;
          }
          case 'clean_content_posts.py': {
            const rows = validateRows(
              ContentPostRowSchema,
              output.content_posts,
              'clean_content_posts.py',
            );
            result.samples.contentPosts = rows.slice(0, SAMPLE_ROWS_PER_TABLE);
            const upsertResult =
              await this.contentPostsUpsert.upsertContentPosts(
                brand,
                rows,
                originalFilename,
                { dryRun: options.dryRun, userId: options.userId },
              );
            result.results.contentPosts = await this.reconcile(
              'contentPosts',
              brand,
              upsertResult,
              options,
            );
            break;
          }
          case 'clean_kol_performance.py': {
            const rows = validateRows(
              KolPerformanceEntryRowSchema,
              output.kol_performance_entries,
              'clean_kol_performance.py',
            );
            result.samples.kolPerformanceEntries = rows.slice(
              0,
              SAMPLE_ROWS_PER_TABLE,
            );
            const upsertResult =
              await this.kolPerformanceUpsert.upsertKolPerformance(
                brand,
                rows,
                originalFilename,
                {
                  dryRun: options.dryRun,
                  userId: options.userId,
                  pendingCreators,
                },
              );
            result.results.kolPerformanceEntries = await this.reconcile(
              'kolPerformanceEntries',
              brand,
              upsertResult,
              options,
            );
            break;
          }
        }
      } catch (err) {
        // A validated-shape mismatch (a parser renamed/added/removed a
        // field) or any other unexpected failure in this script's
        // upsert step — same "stop here, report why" treatment as
        // brand_not_detected above, rather than silently skipping this
        // table or letting bad data through.
        result.error = err instanceof Error ? err.message : String(err);
        this.logger.error(
          `${originalFilename}: ${script} failed: ${result.error}`,
        );
        return result;
      }
    }

    return result;
  }

  // Shared by preview/commit below — writes each buffer to a real temp
  // file (the xlsx reader opens by path via XLSX.readFile), runs importFile, and always cleans up the temp file
  // afterward. `optionsFor` is per-file since commit's confirmedFull
  // differs per uploaded file.
  private async runUploadedFiles(
    files: { originalname: string; buffer: Buffer }[],
    optionsFor: (file: { originalname: string }) => ImportFileOptions,
  ): Promise<FileImportResult[]> {
    const results: FileImportResult[] = [];
    for (const file of files) {
      const tempPath = path.join(
        os.tmpdir(),
        `import-${Date.now()}-${Math.random().toString(36).slice(2)}-${file.originalname}`,
      );
      // A CSV is converted to a one-sheet xlsx so the parsers never know
      // the difference; originalname (brand/sheet detection) stays the CSV's.
      const isCsv = /\.csv$/i.test(file.originalname);
      await fs.writeFile(
        isCsv ? `${tempPath}.xlsx` : tempPath,
        isCsv ? csvToXlsx(file.buffer, file.originalname) : file.buffer,
      );
      try {
        results.push(
          await this.importFile(
            isCsv ? `${tempPath}.xlsx` : tempPath,
            file.originalname,
            optionsFor(file),
          ),
        );
      } finally {
        await fs
          .unlink(isCsv ? `${tempPath}.xlsx` : tempPath)
          .catch(() => undefined);
      }
    }
    return results;
  }

  // POST /import/preview — parses and matches for real, writes nothing.
  async previewUploadedFiles(
    files: { originalname: string; buffer: Buffer }[],
    fileSheetOverrides: FileSheetOverrides[] = [],
    fileBrandOverrides: FileBrandOverride[] = [],
  ): Promise<FileImportResult[]> {
    const overridesByFilename = new Map(
      fileSheetOverrides.map((s) => [s.filename, s.sheetOverrides] as const),
    );
    const brandOverrideByFilename = new Map(
      fileBrandOverrides.map((b) => [b.filename, b.brand] as const),
    );
    return this.runUploadedFiles(files, (file) => ({
      dryRun: true,
      sheetOverrides: overridesByFilename.get(file.originalname),
      brandOverride: brandOverrideByFilename.get(file.originalname),
    }));
  }

  // POST /import/commit — the browser re-submits the SAME files it sent
  // to /import/preview (no server-side session — see the desync guard in
  // importer.controller.ts) plus `decisions`, the
  // per-file table confirmations. importer.controller.ts has already
  // validated `decisions` lines up with `files` by filename/order before
  // this is called.
  async commitUploadedFiles(
    files: { originalname: string; buffer: Buffer }[],
    decisions: FileDecisions[],
    userId: string,
    fileSheetOverrides: FileSheetOverrides[] = [],
    fileBrandOverrides: FileBrandOverride[] = [],
  ): Promise<FileImportResult[]> {
    const decisionByFilename = new Map(
      decisions.map((d) => [d.filename, d] as const),
    );
    const overridesByFilename = new Map(
      fileSheetOverrides.map((s) => [s.filename, s.sheetOverrides] as const),
    );
    const brandOverrideByFilename = new Map(
      fileBrandOverrides.map((b) => [b.filename, b.brand] as const),
    );
    return this.runUploadedFiles(files, (file) => ({
      dryRun: false,
      confirmedFull: decisionByFilename.get(file.originalname)?.confirmedFull,
      userId,
      sheetOverrides: overridesByFilename.get(file.originalname),
      brandOverride: brandOverrideByFilename.get(file.originalname),
    }));
  }
}
