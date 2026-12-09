import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import type { KolEntryType } from '../../generated/prisma/client.js';
import {
  emptySummary,
  recordSkip,
  recordBulkSkip,
  computeDateScope,
  IMPORT_CONCURRENCY,
  isUniqueConstraintError,
  hasRealChanges,
  findThenWrite,
  mapWithConcurrency,
  toDecimalInput,
  toIntInput,
  toBigIntInput,
  toStrInput,
  normalizePlatform,
  creatorKey,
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

// kol_product_shipments.ship_status is a real 2-value enum (booked/shipped),
// not free text — the sheet's raw text encodes both the status AND the
// courier at once ("Shipped by Mycloud"), so this splits it into the two
// columns it actually maps to. Real data (checked 2026-09-11) is 99.8%
// covered by these 3 patterns (Booked / Shipped by Mycloud / Shipped by
// Us, case-insensitive) — the rest ("Not Yet", "ส่งแมส") is unrecognized on
// purpose rather than guessed at, and gets flagged via recordSkip instead
// of silently forced into one of the two enum values.
function parseShipStatus(
  raw: string,
):
  | { status: 'booked' | 'shipped'; shipBy: 'us' | 'mycloud' | null }
  | 'unmapped'
  | null {
  const s = (raw ?? '').trim();
  if (!s) return null;
  if (/^booked$/i.test(s)) return { status: 'booked', shipBy: null };
  if (/^shipped by mycloud$/i.test(s))
    return { status: 'shipped', shipBy: 'mycloud' };
  if (/^shipped by us$/i.test(s)) return { status: 'shipped', shipBy: 'us' };
  return 'unmapped';
}

// ---- kol_performance_entries ----
@Injectable()
export class KolPerformanceUpsertService {
  private readonly logger = new Logger(KolPerformanceUpsertService.name);

  constructor(private readonly prisma: PrismaService) {}

  async upsertKolPerformance(
    brand: string,
    entries: {
      account_name_raw: string;
      platform_raw: string;
      period_month: string;
      entry_type: string;
      round_status: string;
      rate_card: string;
      period_post: string;
      period_code: string;
      commission_pct: string;
      commission_amount: string;
      ads_cost: string;
      post_link: string;
      has_ads: boolean;
      gencode: string;
      impressions: string;
      reach: string;
      engagement: string;
      likes: string;
      comments: string;
      shares: string;
      saves: string;
      product_write_off_cost: string;
      gmv: string;
      best_selling_sku: string;
      best_selling_sku_revenue: string;
      product_name: string;
      qty: string;
      product_cost: string;
      ship_status: string;
      tracking_no: string;
      address: string;
      source_row: number;
    }[],
    // Same reasoning as ContentPostsUpsertService.upsertContentPosts — the
    // caller's real filename, not each row's own source_file (the
    // randomized temp path the script was actually invoked against).
    originalFilename: string,
    options: UpsertOptions = {},
  ): Promise<UpsertResult> {
    const dryRun = options.dryRun ?? false;
    const summary = emptySummary();
    const seenIds: (number | bigint)[] = [];
    // Rows with no period_month yet (not-yet-posted) don't count toward
    // scope — same reasoning as excluding them from candidacy below: a
    // row with no date can't claim coverage of any range.
    const scope = computeDateScope(
      entries.filter((e) => e.period_month).map((e) => e.period_month),
    );
    const brandId = await resolveBrandId(this.prisma, this.logger, brand);
    if (brandId === null) {
      recordBulkSkip(summary, `brand '${brand}' not found`, entries);
      return { ...summary, seenIds, scope };
    }

    await mapWithConcurrency(entries, IMPORT_CONCURRENCY, async (e) => {
      if (!e.account_name_raw || !e.platform_raw) {
        const missing = [
          !e.account_name_raw && 'account name',
          !e.platform_raw && 'platform',
        ]
          .filter(Boolean)
          .join(', ');
        recordSkip(
          summary,
          `row for '${e.account_name_raw || '(no account)'}' missing ${missing}`,
          e,
        );
        return;
      }
      const platform = normalizePlatform(e.platform_raw);
      // Case-insensitive on both accountName AND platform — raw sheet
      // text doesn't always match the stored Creator's exact casing, and
      // normalizePlatform() doesn't always agree with how the creators
      // import stored the value (confirmed: 88/127 of Laka's "no matching
      // creator" skips were exactly this — e.g. wanted "Tiktok live",
      // stored as "Tiktok Live" — same platform, different capitalization).
      const creator = await this.prisma.creator.findFirst({
        where: {
          accountName: { equals: e.account_name_raw, mode: 'insensitive' },
          platform: { equals: platform, mode: 'insensitive' },
        },
      });
      if (!creator) {
        // Preview: this upload's own creators step would create it.
        if (
          dryRun &&
          options.pendingCreators?.has(creatorKey(e.account_name_raw, platform))
        ) {
          summary.inserted++;
          return;
        }
        recordSkip(
          summary,
          `no matching creator for '${e.account_name_raw}' (${platform})`,
          e,
        );
        return;
      }
      // Read-only lookup first — under dryRun, or when the link already
      // exists, there's nothing to write. A brand-new link in dryRun has
      // no real id yet, so this row (and the link it'd need) would simply
      // be created together — same reasoning as CreatorsUpsertService.
      const existingCampaignLink =
        await this.prisma.creatorBrandCampaign.findUnique({
          where: { creatorId_brandId: { creatorId: creator.id, brandId } },
        });
      if (!existingCampaignLink && dryRun) {
        summary.inserted++;
        return;
      }
      const campaign =
        existingCampaignLink ??
        (await this.prisma.creatorBrandCampaign.upsert({
          where: { creatorId_brandId: { creatorId: creator.id, brandId } },
          create: { creatorId: creator.id, brandId },
          update: {},
        }));

      // A KOL who's "Confirmed" but hasn't posted yet has no period_post to
      // derive a month from at all (confirmed on EQQ/CLM — neither brand's
      // sheet has a month-block label anywhere) — periodMonth stays
      // unknown rather than dropping the row until it happens to post.
      const hasMonth = Boolean(e.period_month);
      const periodMonth = hasMonth ? new Date(e.period_month) : null;
      const entryType = e.entry_type as KolEntryType;
      const data = {
        // Stored verbatim, whatever the sheet says — round_status is free
        // text (see schema comment); no brand's vocabulary is treated as
        // more "correct" than another's.
        roundStatus: toStrInput(e.round_status),
        rateCard: toDecimalInput(e.rate_card),
        periodPost: e.period_post ? new Date(e.period_post) : undefined,
        periodCode: toStrInput(e.period_code),
        commissionPct: toDecimalInput(e.commission_pct),
        commissionAmount: toDecimalInput(e.commission_amount),
        adsCost: toDecimalInput(e.ads_cost),
        postLink: toStrInput(e.post_link),
        hasAds: Boolean(e.has_ads),
        gencode: toStrInput(e.gencode),
        impressions: toBigIntInput(e.impressions),
        reach: toBigIntInput(e.reach),
        engagement: toBigIntInput(e.engagement),
        likes: toIntInput(e.likes),
        comments: toIntInput(e.comments),
        shares: toIntInput(e.shares),
        saves: toIntInput(e.saves),
        productWriteOffCost: toDecimalInput(e.product_write_off_cost),
        gmv: toDecimalInput(e.gmv),
        bestSellingSku: toStrInput(e.best_selling_sku),
        bestSellingSkuRevenue: toDecimalInput(e.best_selling_sku_revenue),
        periodMonth: periodMonth ?? undefined,
        isDeleted: false,
        updatedAt: new Date(),
        updatedBy: options.userId,
      };
      // Same reason as DailySalesUpsertService: this table's real unique
      // index is partial + NULLS NOT DISTINCT (hand-added SQL, per the
      // schema's own note — schema.prisma's plain @@unique can't express
      // either), so Postgres has no ON CONFLICT target for .upsert() to
      // use ("no unique or exclusion constraint matching the ON CONFLICT
      // specification"). find-then-create/update instead.
      //
      // Try the known-month identity FIRST, and only fall back to position
      // (source_file + source_row) when that finds nothing — NOT a single
      // OR of both. A blind OR is wrong once period_month is known: Laka's
      // sheet packs ~11 month-blocks into one file, each with its own row
      // numbering, so the same source_row genuinely repeats across
      // different months for the same creator (confirmed against real
      // data — e.g. 'reviewchoey' has source_row=10 in both its Sep and
      // Oct rows). An unconditional OR let a known-month row match a
      // DIFFERENT month's row purely because their source_row collided,
      // silently overwriting that row's period_month, colliding with the
      // real owner, and getting "recovered" by deleting it — every
      // upload, forever (visible as a permanent 1-row churn on re-import).
      // The fallback still matters: a row created on a day it was still
      // unposted (position-matched, period_month unknown) needs to be
      // found again once it finally has a real period_month, or it'd
      // create a second row instead of filling in the first — but that
      // lookup only needs to run when the known-month lookup comes up
      // empty, never as an alternate match for a row whose month is
      // already resolved.
      const findExisting = async () => {
        if (hasMonth) {
          const byMonth = await this.prisma.kolPerformanceEntry.findFirst({
            where: { campaignId: campaign.id, entryType, periodMonth },
          });
          if (byMonth) return byMonth;
        }
        return this.prisma.kolPerformanceEntry.findFirst({
          where: {
            campaignId: campaign.id,
            entryType,
            sourceFile: originalFilename,
            sourceRow: e.source_row,
          },
        });
      };
      // Set only by the conflict-recovery branch below, when the row
      // findThenWrite matched/created isn't the one that ends up owning
      // this entry (it got deleted in favor of conflictOwner instead) —
      // findThenWrite has no way to know that happened, so its own
      // existingId would otherwise point at a row that no longer exists.
      let redirectedEntryId: number | bigint | null = null;
      const { wasCreate, wasChanged, existingId } = await findThenWrite(
        findExisting,
        () =>
          this.prisma.kolPerformanceEntry.create({
            data: {
              campaignId: campaign.id,
              entryType,
              sourceFile: originalFilename,
              sourceRow: e.source_row,
              createdAt: new Date(),
              ...data,
            },
          }),
        async (existing, dryRun) => {
          if (!hasRealChanges(existing, data)) return false;
          if (dryRun) return true;
          try {
            await this.prisma.kolPerformanceEntry.update({
              where: { id: existing.id },
              data,
            });
            return true;
          } catch (err) {
            if (!isUniqueConstraintError(err) || !hasMonth) throw err;
            // The row we're updating was matched by position (a
            // placeholder from a day this entry's month was still
            // unknown) — writing the now-known periodMonth into it just
            // collided with a DIFFERENT row that already legitimately
            // owns that exact (campaign, period_month, entry_type), e.g.
            // two rows converged on the same month once both became
            // known. Update that row instead of failing the whole
            // import, and drop the now-redundant placeholder so it
            // doesn't linger as an orphaned duplicate.
            //
            // (This recovery only ever runs for a real write, never
            // under dryRun — see the early `if (dryRun) return true`
            // above. A preview can't predict this rare race outcome
            // without actually attempting the write; the real commit's
            // existing recovery logic still handles it correctly when it
            // happens.)
            const conflictOwner =
              await this.prisma.kolPerformanceEntry.findFirst({
                where: { campaignId: campaign.id, periodMonth, entryType },
              });
            if (!conflictOwner) throw err;
            let changed = false;
            if (hasRealChanges(conflictOwner, data)) {
              await this.prisma.kolPerformanceEntry.update({
                where: { id: conflictOwner.id },
                data,
              });
              changed = true;
            }
            if (conflictOwner.id !== existing.id) {
              await this.prisma.kolPerformanceEntry
                .delete({ where: { id: existing.id } })
                .catch(() => undefined);
            }
            redirectedEntryId = conflictOwner.id;
            return changed;
          }
        },
        dryRun,
      );
      const resolvedEntryId = redirectedEntryId ?? existingId;
      if (resolvedEntryId !== null) seenIds.push(resolvedEntryId);
      if (wasCreate) summary.inserted++;
      else if (wasChanged) summary.updated++;
      else summary.unchanged++;

      // ---- kol_product_shipments — one row per performance entry ----
      // Plan A (decided 2026-09-11): this import is
      // always the source of truth for these fields — every re-import
      // overwrites whatever's stored, unconditionally, even once a manual
      // web-entry correction path exists. resolvedEntryId is only null
      // when the entry above was a brand-new row under dryRun (nothing
      // was actually created yet, so there's no id to attach a shipment
      // to) — same guard upsertKolPerformance itself uses for seenIds.
      if (resolvedEntryId !== null) {
        const parsedShipStatus = parseShipStatus(e.ship_status);
        if (parsedShipStatus === 'unmapped') {
          recordSkip(
            summary,
            `unrecognized SHIPMENT value '${e.ship_status}' for ` +
              `'${e.account_name_raw}' — not recorded, needs mapping review`,
            e,
          );
        } else if (parsedShipStatus !== null) {
          const performanceId = resolvedEntryId;
          const shipmentData = {
            productName: toStrInput(e.product_name),
            qty: toIntInput(e.qty),
            productCost: toDecimalInput(e.product_cost),
            shipStatus: parsedShipStatus.status,
            shipBy: parsedShipStatus.shipBy,
            trackingNo: toStrInput(e.tracking_no),
            address: toStrInput(e.address),
            updatedAt: new Date(),
            updatedBy: options.userId,
          };
          await findThenWrite(
            () =>
              this.prisma.kolProductShipment.findFirst({
                where: { performanceId, isDeleted: false },
              }),
            () =>
              this.prisma.kolProductShipment.create({
                data: {
                  campaignId: campaign.id,
                  performanceId,
                  createdAt: new Date(),
                  ...shipmentData,
                },
              }),
            async (existing, dryRun) => {
              if (!hasRealChanges(existing, shipmentData)) return false;
              if (dryRun) return true;
              await this.prisma.kolProductShipment.update({
                where: { id: existing.id },
                data: shipmentData,
              });
              return true;
            },
            dryRun,
          );
        }
      }
    });
    return { ...summary, seenIds, scope };
  }

  // Same shape/reasoning as DailySalesUpsertService.findDailySalesDeletionCandidates,
  // except brand-scoping goes through campaign.brandId (there's no direct
  // brandId column on this table).
  async findKolPerformanceDeletionCandidates(
    brand: string,
    scope: DateScope,
    seenIds: (number | bigint)[],
  ): Promise<DeletionCandidate[]> {
    const brandId = await resolveBrandId(this.prisma, this.logger, brand);
    if (brandId === null) return [];
    const rows = await this.prisma.kolPerformanceEntry.findMany({
      where: {
        campaign: { brandId },
        isDeleted: false,
        // A not-yet-posted entry (periodMonth null) has no date to be
        // "missing from a range" with — same reasoning already applied
        // to matching (see upsertKolPerformance's findExisting).
        periodMonth: { not: null, gte: scope.from, lte: scope.to },
        id: { notIn: seenIds.map((id) => BigInt(id)) },
      },
      include: { campaign: { include: { creator: true } } },
    });
    return rows.map((r) => ({
      id: r.id.toString(),
      summary: {
        periodMonth: r.periodMonth?.toISOString().slice(0, 7),
        entryType: r.entryType,
        creator: r.campaign.creator.accountName,
      },
    }));
  }

  // See DailySalesUpsertService.softDeleteDailySales for the full
  // reasoning (idempotent, atomic, confirmed-scope-only).
  async softDeleteKolPerformance(
    ids: string[],
    userId: string,
  ): Promise<number> {
    if (ids.length === 0) return 0;
    const { count } = await this.prisma.kolPerformanceEntry.updateMany({
      where: { id: { in: ids.map((id) => BigInt(id)) }, isDeleted: false },
      data: { isDeleted: true, updatedBy: userId, updatedAt: new Date() },
    });
    return count;
  }
}
