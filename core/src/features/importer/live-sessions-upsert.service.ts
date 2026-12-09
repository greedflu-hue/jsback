import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import type {
  PlatformCode,
  LiveStatus,
} from '../../generated/prisma/client.js';
import {
  emptySummary,
  recordSkip,
  recordBulkSkip,
  computeDateScope,
  IMPORT_CONCURRENCY,
  hasRealChanges,
  findThenWrite,
  mapWithConcurrency,
  toDecimalInput,
  toIntInput,
  toStrInput,
  resolveBrandId,
} from './upsert-helpers.js';
import type {
  UpsertResult,
  UpsertOptions,
  DateScope,
  DeletionCandidate,
} from './upsert-helpers.js';
export type {
  UpsertResult,
  UpsertOptions,
  DateScope,
  DeletionCandidate,
} from './upsert-helpers.js';

// ---- official_live_sessions + affiliate_live_sessions ----
// Kept together (not split further) — they share parseEntryDate/
// combineDateTime and nearly the whole no-time-row branch, and the
// live-sessions-parser.ts already treats them as one
// combined output (both sheets read from one workbook, one is_paid flag
// distinguishing them).
// Creators store the platform as the sheet-style label (see the creators
// importer), not the PlatformCode value an affiliate session carries.
const CREATOR_PLATFORM_LABELS: Record<string, string> = {
  tiktok: 'TikTok',
  shopee: 'Shopee',
  lazada: 'Lazada',
};

@Injectable()
export class LiveSessionsUpsertService {
  private readonly logger = new Logger(LiveSessionsUpsertService.name);

  constructor(private readonly prisma: PrismaService) {}

  // parseEntryDate/combineDateTime split "does this row have a real date"
  // from "does it also have a real time" — a slot can be booked (MC
  // assigned, status=scheduled) before the sheet's time columns are
  // filled in, and that's still worth importing (see the schema's own
  // comment on OfficialLiveSession) as long as the date itself is real.
  private parseEntryDate(dateIso: string): Date | null {
    if (!dateIso) return null;
    const d = new Date(`${dateIso}T00:00:00Z`);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  // combineDateTime handles the "crosses midnight" bug the schema's own
  // comment calls out (a real bug in the old RDL sheet) — if end_time is
  // *earlier* than start_time, the session ran past midnight, so ended_at
  // gets bumped to the next day.
  private combineDateTime(dateIso: string, hhmm: string): Date | null {
    if (!hhmm) return null;
    const [h, m] = hhmm.split(':').map(Number);
    if (Number.isNaN(h) || Number.isNaN(m)) return null;
    const d = this.parseEntryDate(dateIso);
    if (!d) return null;
    d.setUTCHours(h, m, 0, 0);
    return d;
  }

  async upsertOfficialLive(
    brand: string,
    sessions: {
      entry_date: string;
      platform: string;
      campaign: string;
      start_time: string;
      end_time: string;
      mc_name: string;
      cost: string;
      status: string;
      revenue: string;
      viewers: string;
      avg_view_duration_sec: string;
      comment_rate: string;
      tap_through_rate: string;
      tap_through_rate_preview: string;
      order_rate: string;
      remarks: string;
    }[],
    options: UpsertOptions = {},
  ): Promise<UpsertResult> {
    const dryRun = options.dryRun ?? false;
    const summary = emptySummary();
    const seenIds: (number | bigint)[] = [];
    const scope = computeDateScope(sessions.map((s) => s.entry_date));
    const brandId = await resolveBrandId(this.prisma, this.logger, brand);
    if (brandId === null) {
      recordBulkSkip(summary, `brand '${brand}' not found`, sessions);
      return { ...summary, seenIds, scope };
    }

    // Two rooms can go live on one platform at the same minute (dinto
    // 8 Aug 14:30: two Shopee lives). The row key must not collapse them, so
    // a session's slot is its order among the sheet's rows that share
    // platform + start time. Same all-or-nothing time rule as below.
    const slotOf = new Map<(typeof sessions)[number], number>();
    const startsSeen = new Map<string, number>();
    for (const s of sessions) {
      const start = this.combineDateTime(s.entry_date, s.start_time);
      const end = this.combineDateTime(s.entry_date, s.end_time);
      if (start === null || end === null) continue;
      const key = `${s.platform}|${start.getTime()}`;
      const n = startsSeen.get(key) ?? 0;
      startsSeen.set(key, n + 1);
      slotOf.set(s, n);
    }

    await mapWithConcurrency(sessions, IMPORT_CONCURRENCY, async (s) => {
      const entryDate = this.parseEntryDate(s.entry_date);
      if (!entryDate) {
        recordSkip(summary, `row missing/invalid entry date`, s);
        return;
      }
      const slot = slotOf.get(s) ?? 0;
      const startedAtRaw = this.combineDateTime(s.entry_date, s.start_time);
      let endedAtRaw = this.combineDateTime(s.entry_date, s.end_time);
      // All-or-nothing: a row with only one of the two times is treated
      // the same as having neither (see the "no-time" branch below) —
      // simpler and safer than guessing what a lone time means.
      const hasTime = startedAtRaw !== null && endedAtRaw !== null;
      if (hasTime && endedAtRaw!.getTime() <= startedAtRaw.getTime()) {
        endedAtRaw = new Date(endedAtRaw!.getTime() + 24 * 60 * 60 * 1000);
      }
      const startedAt = hasTime ? startedAtRaw : null;
      const endedAt = hasTime ? endedAtRaw : null;

      const platform = s.platform as PlatformCode;
      const data = {
        entryDate,
        campaign: toStrInput(s.campaign),
        endedAt,
        mcName: toStrInput(s.mc_name),
        mcCost: toDecimalInput(s.cost),
        status: s.status as LiveStatus,
        revenue: toDecimalInput(s.revenue),
        viewers: toIntInput(s.viewers),
        avgViewDurationSec: toIntInput(s.avg_view_duration_sec),
        commentRate: toDecimalInput(s.comment_rate),
        tapThroughRate: toDecimalInput(s.tap_through_rate),
        tapThroughRatePreview: toDecimalInput(s.tap_through_rate_preview),
        orderRate: toDecimalInput(s.order_rate),
        remarks: toStrInput(s.remarks),
        isDeleted: false,
        updatedAt: new Date(),
        updatedBy: options.userId,
      };

      if (!hasTime) {
        // Booked but no time yet — no stable identity to match a
        // previous upload against (see the schema comment on
        // OfficialLiveSession), so never matched against an existing row,
        // always a fresh insert. The row this creates IS pushed to
        // seenIds, though (unlike the matched branch below, there's just
        // no `find()` step to source an existingId from) — otherwise it
        // would immediately count as its own deletion candidate the
        // moment this same commit's reconciliation pass runs, since
        // nothing else ever "saw" it. What SHOULD show up as a candidate
        // is the *previous* no-time placeholder for this same booking (if
        // any), which this fresh row doesn't replace by matching — it
        // just naturally out-survives it once the old one falls out of
        // seenIds on this upload.
        if (!dryRun) {
          const created = await this.prisma.officialLiveSession.create({
            data: {
              brandId,
              platform,
              startedAt,
              createdAt: new Date(),
              ...data,
            },
          });
          seenIds.push(created.id);
        }
        summary.inserted++;
        return;
      }

      const where = {
        brandId_platform_startedAt_slot: {
          brandId,
          platform,
          startedAt: startedAt!,
          slot,
        },
      };
      const findExisting = () =>
        this.prisma.officialLiveSession.findUnique({ where }).catch(() => null);
      const { wasCreate, wasChanged, existingId } = await findThenWrite(
        findExisting,
        () =>
          this.prisma.officialLiveSession.create({
            data: {
              brandId,
              platform,
              startedAt,
              slot,
              createdAt: new Date(),
              ...data,
            },
          }),
        async (existing, dryRun) => {
          if (!hasRealChanges(existing, data)) return false;
          if (!dryRun) {
            await this.prisma.officialLiveSession.update({ where, data });
          }
          return true;
        },
        dryRun,
      );
      if (existingId !== null) seenIds.push(existingId);
      if (wasCreate) summary.inserted++;
      else if (wasChanged) summary.updated++;
      else summary.unchanged++;
    });
    return { ...summary, seenIds, scope };
  }

  // live-sessions-parser.ts tags is_paid directly (from which sheet the
  // row came from — paid vs unpaid, not string-matched) — used
  // to be derived here from source_file naming, which never actually
  // matched anything, since "unpaid" only appears in the sheet name, not
  // the workbook filename. Confirmed wrong 2026-09-09: CLM's 6 real rows
  // (all from the Unpaid sheet) were being stored as is_paid=true.
  //
  // `sessions` already combines BOTH the Paid and Unpaid sheets (see
  // live-sessions-parser.ts) — the scope/seenIds computed here cover both
  // together, which matters for delete-reconciliation: scoping only one
  // sheet's rows would make the other sheet's rows look falsely "missing".
  async upsertAffiliateLive(
    brand: string,
    sessions: {
      entry_date: string;
      platform: string;
      campaign: string;
      start_time: string;
      end_time: string;
      mc_name: string;
      cost: string;
      status: string;
      revenue: string;
      viewers: string;
      avg_view_duration_sec: string;
      comment_rate: string;
      tap_through_rate: string;
      order_rate: string;
      remarks: string;
      is_paid: boolean;
      source_file: string;
    }[],
    options: UpsertOptions = {},
  ): Promise<UpsertResult> {
    const dryRun = options.dryRun ?? false;
    const summary = emptySummary();
    const seenIds: (number | bigint)[] = [];
    if (sessions.length === 0) return { ...summary, seenIds, scope: null };
    const scope = computeDateScope(sessions.map((s) => s.entry_date));
    const brandId = await resolveBrandId(this.prisma, this.logger, brand);
    if (brandId === null) {
      recordBulkSkip(summary, `brand '${brand}' not found`, sessions);
      return { ...summary, seenIds, scope };
    }

    await mapWithConcurrency(sessions, IMPORT_CONCURRENCY, async (s) => {
      const entryDate = this.parseEntryDate(s.entry_date);
      if (!entryDate) {
        recordSkip(summary, `row missing/invalid entry date`, s);
        return;
      }
      const startedAtRaw = this.combineDateTime(s.entry_date, s.start_time);
      let endedAtRaw = this.combineDateTime(s.entry_date, s.end_time);
      const hasTime = startedAtRaw !== null && endedAtRaw !== null;
      if (hasTime && endedAtRaw!.getTime() <= startedAtRaw.getTime()) {
        endedAtRaw = new Date(endedAtRaw!.getTime() + 24 * 60 * 60 * 1000);
      }
      const startedAt = hasTime ? startedAtRaw : null;
      const endedAt = hasTime ? endedAtRaw : null;

      // "MC" column holds the creator's own handle for affiliate live
      // (closed decision — see System_Design_Reference.md's
      // affiliate_live_sessions note: "MC" here means the creator, not a
      // separate host like official_live_sessions.mc_name) — resolve it
      // against creators.accountName the same way upsertKolPerformance
      // resolves account_name_raw. Matched by name only, not name+platform,
      // since this sheet has no signal for which of a creator's platform
      // rows the handle belongs to — an accepted ambiguity, same as
      // leaving it unmatched (falls back to null either way).
      const findCreator = () =>
        this.prisma.creator.findFirst({
          where: { accountName: { equals: s.mc_name, mode: 'insensitive' } },
        });
      let creator = s.mc_name ? await findCreator() : null;
      // A handle that has no creators row yet (it only ever shows up in an
      // affiliate sheet, never in a KOL/creators one) gets one, so the
      // session links to it. Not in a preview — that writes nothing.
      const platformLabel = CREATOR_PLATFORM_LABELS[s.platform];
      if (!creator && s.mc_name && platformLabel && !dryRun) {
        try {
          creator = await this.prisma.creator.create({
            data: {
              accountName: s.mc_name,
              platform: platformLabel,
              createdAt: new Date(),
            },
          });
        } catch {
          // Two rows for the same new handle ran in parallel; the other won.
          creator = await findCreator();
        }
      }
      const creatorId = creator?.id ?? null;

      // creatorId is nullable, which — same as DailySalesUpsertService's
      // adChannel — Prisma's compound WhereUniqueInput can't take at
      // runtime ("Argument creatorId must not be null"), so find-then-
      // create/update by id here too. OR-matched against both the
      // resolved creatorId AND null so a row imported before this
      // creator was resolvable (or before this fix existed) gets found
      // and filled in, instead of creating a duplicate row once its real
      // creatorId becomes known — same pattern as content_posts/
      // kol_performance_entries' dual-identity matching.
      const platform = s.platform as PlatformCode;
      const data = {
        entryDate,
        campaign: toStrInput(s.campaign),
        endedAt,
        creatorId,
        cost: toDecimalInput(s.cost),
        status: s.status as LiveStatus,
        revenue: toDecimalInput(s.revenue),
        viewers: toIntInput(s.viewers),
        avgViewDurationSec: toIntInput(s.avg_view_duration_sec),
        commentRate: toDecimalInput(s.comment_rate),
        tapThroughRate: toDecimalInput(s.tap_through_rate),
        orderRate: toDecimalInput(s.order_rate),
        remarks: toStrInput(s.remarks),
        // In `data` (not just the create-only block below) so a row
        // already imported under the old source_file-guessing bug gets
        // self-corrected on re-import instead of staying wrong forever —
        // hasRealChanges() below compares against this same `data`.
        isPaid: s.is_paid,
        isDeleted: false,
        updatedAt: new Date(),
        updatedBy: options.userId,
      };

      if (!hasTime) {
        // Same reasoning as upsertOfficialLive's no-time branch — no
        // stable identity to match against a previous upload, so always
        // a fresh insert; the created row IS pushed to seenIds (see that
        // branch's comment for why).
        if (!dryRun) {
          const created = await this.prisma.affiliateLiveSession.create({
            data: {
              brandId,
              platform,
              startedAt,
              createdAt: new Date(),
              ...data,
            },
          });
          seenIds.push(created.id);
        }
        summary.inserted++;
        return;
      }

      const findExisting = () =>
        this.prisma.affiliateLiveSession.findFirst({
          where: {
            brandId,
            platform,
            startedAt,
            // Paid and Unpaid sheets are separate rows even when the
            // creator/platform/start time collide.
            isPaid: s.is_paid,
            OR: [{ creatorId }, { creatorId: null }],
          },
        });
      const { wasCreate, wasChanged, existingId } = await findThenWrite(
        findExisting,
        () =>
          this.prisma.affiliateLiveSession.create({
            data: {
              brandId,
              platform,
              startedAt,
              createdAt: new Date(),
              ...data,
            },
          }),
        async (existing, dryRun) => {
          if (!hasRealChanges(existing, data)) return false;
          if (!dryRun) {
            await this.prisma.affiliateLiveSession.update({
              where: { id: existing.id },
              data,
            });
          }
          return true;
        },
        dryRun,
      );
      if (existingId !== null) seenIds.push(existingId);
      if (wasCreate) summary.inserted++;
      else if (wasChanged) summary.updated++;
      else summary.unchanged++;
    });
    return { ...summary, seenIds, scope };
  }

  // ---- deletion candidates ----
  // Same shape/reasoning as DailySalesUpsertService.findDailySalesDeletionCandidates.

  async findOfficialLiveDeletionCandidates(
    brand: string,
    scope: DateScope,
    seenIds: (number | bigint)[],
  ): Promise<DeletionCandidate[]> {
    const brandId = await resolveBrandId(this.prisma, this.logger, brand);
    if (brandId === null) return [];
    const rows = await this.prisma.officialLiveSession.findMany({
      where: {
        brandId,
        isDeleted: false,
        // entryDate, not startedAt — startedAt is null for a booked-but-
        // no-time-yet row, which must still be scoped/reconciled by its
        // real (always-known) date.
        entryDate: { gte: scope.from, lte: scope.to },
        id: { notIn: seenIds.map((id) => BigInt(id)) },
      },
    });
    return rows.map((r) => ({
      id: r.id.toString(),
      summary: {
        entryDate: r.entryDate.toISOString().slice(0, 10),
        startedAt: r.startedAt ? r.startedAt.toISOString() : null,
        platform: r.platform,
        mcName: r.mcName,
      },
    }));
  }

  async findAffiliateLiveDeletionCandidates(
    brand: string,
    scope: DateScope,
    seenIds: (number | bigint)[],
  ): Promise<DeletionCandidate[]> {
    const brandId = await resolveBrandId(this.prisma, this.logger, brand);
    if (brandId === null) return [];
    const rows = await this.prisma.affiliateLiveSession.findMany({
      where: {
        brandId,
        isDeleted: false,
        // entryDate, not startedAt — see findOfficialLiveDeletionCandidates.
        entryDate: { gte: scope.from, lte: scope.to },
        id: { notIn: seenIds.map((id) => BigInt(id)) },
      },
      include: { creator: { select: { accountName: true } } },
    });
    return rows.map((r) => ({
      id: r.id.toString(),
      summary: {
        entryDate: r.entryDate.toISOString().slice(0, 10),
        startedAt: r.startedAt ? r.startedAt.toISOString() : null,
        platform: r.platform,
        creator: r.creator?.accountName ?? null,
      },
    }));
  }

  // ---- soft-delete on confirmed-full scope ----
  // See DailySalesUpsertService.softDeleteDailySales for the full
  // reasoning (idempotent, atomic, confirmed-scope-only).

  async softDeleteOfficialLive(ids: string[], userId: string): Promise<number> {
    if (ids.length === 0) return 0;
    const { count } = await this.prisma.officialLiveSession.updateMany({
      where: { id: { in: ids.map((id) => BigInt(id)) }, isDeleted: false },
      data: { isDeleted: true, updatedBy: userId, updatedAt: new Date() },
    });
    return count;
  }

  async softDeleteAffiliateLive(
    ids: string[],
    userId: string,
  ): Promise<number> {
    if (ids.length === 0) return 0;
    const { count } = await this.prisma.affiliateLiveSession.updateMany({
      where: { id: { in: ids.map((id) => BigInt(id)) }, isDeleted: false },
      data: { isDeleted: true, updatedBy: userId, updatedAt: new Date() },
    });
    return count;
  }
}
