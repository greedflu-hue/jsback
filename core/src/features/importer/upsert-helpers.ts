import type { Logger } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import type { PrismaService } from '../../common/prisma/prisma.service.js';

export interface UpsertSummary {
  inserted: number;
  // A matched row whose value actually differs from what's stored — a
  // real write happened, updated_at moved.
  updated: number;
  // A matched row whose value in the file is identical to what's already
  // stored — no write happened, updated_at untouched. Split out from
  // `updated` so "N updated" in the UI means "N rows actually changed",
  // not "N rows existed already" (every re-import of an unchanged file
  // used to report every single row as "updated").
  unchanged: number;
  skipped: number;
  skippedReasons: string[];
  // The actual row(s) behind a few of the skips above, straight out of
  // the sheet — a reason string alone ("missing period_month") doesn't
  // show which columns WERE filled in, which is usually what actually
  // answers "what's wrong with this row." Capped, not one-per-skip.
  skippedSamples: Record<string, unknown>[];
}

// Auto-detected date/period coverage of one table's incoming rows in this
// upload — the scope that a deletion-candidate query below is bounded to.
// null means this table doesn't participate in delete-reconciliation at
// all (creators — master/identity data, not a periodic log) or this
// upload had zero usable dates for it (nothing to trust a "complete for
// this range" claim against).
export interface DateScope {
  from: Date;
  to: Date;
}

// One existing DB row that looks "missing" from this upload within its
// table's detected scope — a candidate for soft-delete once the caller
// confirms the upload is complete for that scope. `summary` carries a few
// display fields (not the full row) so the UI can show staff what they're
// about to remove without leaking every column. `id` is a stringified
// BigInt (this codebase's existing convention — see e.g.
// promotion-campaigns.service.ts's `id: row.id.toString()` — since a raw
// bigint throws on JSON.stringify and there's no global BigInt→JSON
// polyfill here) rather than the DB's native number|bigint.
export interface DeletionCandidate {
  id: string;
  summary: Record<string, unknown>;
}

// What every upsertX method returns. `seenIds` is internal bookkeeping
// (which existing rows this batch matched or created) that deletion-
// candidate queries subtract against — callers outside this service
// shouldn't need it directly.
export interface UpsertResult extends UpsertSummary {
  seenIds: (number | bigint)[];
  scope: DateScope | null;
}

export interface UpsertOptions {
  // Preview mode: every read (matching/identity lookups) still runs for
  // real, but no row is ever created, updated, or soft-deleted. See
  // findThenWrite's own doc comment for why the matching query itself
  // can't differ between modes.
  dryRun?: boolean;
  // Who ran the upload — stamped as updatedBy on every row written, so a
  // re-import by a different user alone doesn't count as a real change
  // (hasRealChanges ignores it, same as updatedAt).
  userId?: string;
  // Preview only: creators this same upload would create (see creatorKey).
  // A preview writes nothing, so a row whose creator is in this set would
  // find it on a real commit — it must not be reported as "no matching
  // creator".
  pendingCreators?: Set<string>;
}

// Same case-insensitive name + platform identity the creator lookups use.
export function creatorKey(accountName: string, platform: string): string {
  return `${accountName.trim().toLowerCase()}|${platform.trim().toLowerCase()}`;
}

const MAX_SKIPPED_SAMPLES = 5;

export function emptySummary(): UpsertSummary {
  return {
    inserted: 0,
    updated: 0,
    unchanged: 0,
    skipped: 0,
    skippedReasons: [],
    skippedSamples: [],
  };
}

// Centralizes the skip bookkeeping so every skip site (missing field, no
// matching creator, brand not found, ...) attaches its row the same way
// instead of repeating the cap check inline everywhere.
export function recordSkip(
  summary: UpsertSummary,
  reason: string,
  row?: Record<string, unknown>,
): void {
  summary.skipped++;
  summary.skippedReasons.push(reason);
  if (row && summary.skippedSamples.length < MAX_SKIPPED_SAMPLES) {
    summary.skippedSamples.push(row);
  }
}

export function recordBulkSkip(
  summary: UpsertSummary,
  reason: string,
  rows: Record<string, unknown>[],
): void {
  summary.skipped = rows.length;
  summary.skippedReasons.push(reason);
  summary.skippedSamples = rows.slice(0, MAX_SKIPPED_SAMPLES);
}

// The scope a table's delete-reconciliation is bounded to — the min/max
// of whatever date values this upload actually carries for it, computed
// from the RAW incoming rows (before per-row validation/skip), so the
// claimed coverage reflects what staff uploaded, not what happened to
// parse cleanly. Invalid/blank dates are dropped rather than poisoning
// the range with `Invalid Date`. Empty input (including a table with 0
// rows this upload) returns null — no rows, no trustworthy claim of
// coverage to reconcile against.
export function computeDateScope(
  rawDates: (string | undefined)[],
): DateScope | null {
  let from: Date | null = null;
  let to: Date | null = null;
  for (const raw of rawDates) {
    if (!raw) continue;
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) continue;
    if (!from || d < from) from = d;
    if (!to || d > to) to = d;
  }
  return from && to ? { from, to } : null;
}

// How many rows' find-then-create/update round trips run at once instead
// of one row waiting on the entire previous row to finish first — this is
// what actually cut a real Laka upload's DB-bound time (~28s of a 34s
// total, confirmed by timing before/after). Each row's identity check
// depends on a value only known after an earlier per-row query resolves
// (e.g. a freshly upserted creator's id), so this can't become a single
// bulk query — running rows concurrently instead of sequentially is what's
// actually available here. 20 is comfortably under Prisma's default pool
// size (num_cpus*2+1) so this doesn't just move the queueing elsewhere.
export const IMPORT_CONCURRENCY = 20;

export function isUniqueConstraintError(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'
  );
}

// Lets update closures skip the actual write when the file's value for a
// field is the same as what's already stored, so `updated_at` only moves
// on a real change instead of every re-import — see valuesEqual below for
// why this isn't just `existing[key] === data[key]`.
function valuesEqual(existingVal: unknown, newVal: unknown): boolean {
  if (newVal === undefined) return true; // omitted from the update — no intent to change it
  if (existingVal == null || newVal === null)
    return existingVal == null && newVal == null;
  if (existingVal instanceof Date) {
    return (
      existingVal.getTime() ===
      new Date(newVal as string | number | Date).getTime()
    );
  }
  if (typeof existingVal === 'bigint') {
    return existingVal === BigInt(newVal as string | number | bigint);
  }
  // Prisma's Decimal (decimal.js) — `===` would compare object identity,
  // never equal even for the same numeric value read back from the DB.
  if (typeof (existingVal as { equals?: unknown }).equals === 'function') {
    return (existingVal as { equals(v: unknown): boolean }).equals(newVal);
  }
  return existingVal === newVal;
}

export function hasRealChanges(
  existing: Record<string, unknown>,
  data: Record<string, unknown>,
): boolean {
  return Object.keys(data).some(
    (key) =>
      key !== 'updatedAt' &&
      key !== 'updatedBy' &&
      !valuesEqual(existing[key], data[key]),
  );
}

/**
 * find-then-create/update, safe under mapWithConcurrency's parallel rows:
 * if two rows in the same batch resolve to the same identity (both see
 * "not found" at the same time — inherent to running rows concurrently
 * instead of one at a time), the loser's create() hits the real DB-level
 * unique index (see each call site's own comment on why it's partial /
 * NULLS NOT DISTINCT and can't just be a Prisma .upsert()) and throws
 * P2002 — recovered here by re-finding and updating instead of letting
 * the whole import fail on what is, semantically, still just an update.
 *
 * `update` receives the full existing row (not just its id) and the
 * `dryRun` flag, runs it through hasRealChanges itself, and returns
 * whether it actually wrote (or would write) anything — lets the caller
 * report `updated` (real write) separately from `unchanged` (matched,
 * nothing to write) in its UpsertSummary.
 *
 * `dryRun` (default false) is preview mode: `find()` still runs for
 * real — preview and commit must use the exact same matching query, or
 * they could disagree about what's missing — but `create()` is never
 * called (nothing to insert yet, so no id to report) and `update` is
 * told to skip its own write too. `existingId` in the return value is
 * what a deletion-candidate scan subtracts against: the id of whatever
 * existing row this call matched or (in a real, non-dry-run create)
 * just created — null for a would-be/actual brand-new insert, since a
 * row that didn't exist before this call can't be a "missing" row.
 */
export async function findThenWrite<TFound extends { id: number | bigint }>(
  find: () => Promise<TFound | null>,
  create: () => Promise<{ id: number | bigint }>,
  update: (existing: TFound, dryRun: boolean) => Promise<boolean>,
  dryRun = false,
): Promise<{
  wasCreate: boolean;
  wasChanged: boolean;
  existingId: number | bigint | null;
}> {
  const existing = await find();
  if (existing) {
    const wasChanged = await update(existing, dryRun);
    return { wasCreate: false, wasChanged, existingId: existing.id };
  }
  if (dryRun) {
    return { wasCreate: true, wasChanged: true, existingId: null };
  }
  try {
    const created = await create();
    return { wasCreate: true, wasChanged: true, existingId: created.id };
  } catch (err) {
    if (!isUniqueConstraintError(err)) throw err;
    const raceWinner = await find();
    if (!raceWinner) throw err;
    const wasChanged = await update(raceWinner, dryRun);
    return { wasCreate: false, wasChanged, existingId: raceWinner.id };
  }
}

export async function mapWithConcurrency<T>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  async function worker(): Promise<void> {
    while (next < items.length) {
      const item = items[next++];
      await fn(item);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, worker),
  );
}

// Parser output comes through as raw strings/numbers — helpers below
// convert to what Prisma expects, treating "", null, undefined as "no
// value" uniformly (the parsers use "" for "not present", not null).
export function toDecimalInput(v: unknown): string | undefined {
  if (v === '' || v === null || v === undefined) return undefined;
  return String(v);
}
export function toIntInput(v: unknown): number | undefined {
  if (v === '' || v === null || v === undefined) return undefined;
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? n : undefined;
}
export function toBigIntInput(v: unknown): bigint | undefined {
  if (v === '' || v === null || v === undefined) return undefined;
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? BigInt(n) : undefined;
}
export function toStrInput(v: unknown): string | undefined {
  if (v === '' || v === null || v === undefined) return undefined;
  return String(v);
}

// Normalizes a raw platform label — Creator.platform is stored via this
// normalization, so resolving a Creator by platform later (from a
// kol_performance row's raw platform_raw) has to apply the exact same rule
// or the lookup silently misses real matches.
const PLATFORM_ALIASES: Record<string, string> = {
  tiktok: 'TikTok',
  'instagram post': 'Instagram',
  instagram: 'Instagram',
  twitter: 'Twitter',
  x: 'Twitter',
  facebook: 'Facebook',
};
export function normalizePlatform(raw: string): string {
  const s = (raw ?? '').trim().toLowerCase();
  if (!s) return s;
  return PLATFORM_ALIASES[s] ?? s[0].toUpperCase() + s.slice(1);
}

// Shared by every *UpsertService (one per table) — takes the caller's own
// Logger so a warning still reads as coming from e.g. "DailySalesUpsertService"
// rather than a generic helper.
export async function resolveBrandId(
  prisma: PrismaService,
  logger: Logger,
  code: string,
): Promise<number | null> {
  const brand = await prisma.brand.findUnique({ where: { code } });
  if (!brand) {
    logger.warn(
      `Brand code '${code}' not found — it must be created before its ` +
        `files can import. Skipping every row for this brand.`,
    );
  }
  return brand?.id ?? null;
}
