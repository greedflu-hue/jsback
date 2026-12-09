import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import type {
  PlatformCode,
  SalesCategory,
  AdChannelCode,
} from '../../generated/prisma/client.js';
import {
  emptySummary,
  recordBulkSkip,
  computeDateScope,
  IMPORT_CONCURRENCY,
  hasRealChanges,
  findThenWrite,
  mapWithConcurrency,
  toDecimalInput,
  toBigIntInput,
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

// ---- daily_sales_entries ----
@Injectable()
export class DailySalesUpsertService {
  private readonly logger = new Logger(DailySalesUpsertService.name);

  constructor(private readonly prisma: PrismaService) {}

  async upsertDailySales(
    brand: string,
    entries: {
      entry_date: string;
      platform: string;
      category: string;
      ad_channel: string;
      revenue: string;
      expense: string;
      impressions_views: string;
    }[],
    options: UpsertOptions = {},
  ): Promise<UpsertResult> {
    const dryRun = options.dryRun ?? false;
    const summary = emptySummary();
    const seenIds: (number | bigint)[] = [];
    const scope = computeDateScope(entries.map((e) => e.entry_date));
    const brandId = await resolveBrandId(this.prisma, this.logger, brand);
    if (brandId === null) {
      recordBulkSkip(summary, `brand '${brand}' not found`, entries);
      return { ...summary, seenIds, scope };
    }

    await mapWithConcurrency(entries, IMPORT_CONCURRENCY, async (e) => {
      const adChannel = (e.ad_channel || undefined) as
        AdChannelCode | undefined;
      const entryDate = new Date(e.entry_date);
      const platform = e.platform as PlatformCode;
      const category = e.category as SalesCategory;
      const data = {
        revenue: toDecimalInput(e.revenue),
        expense: toDecimalInput(e.expense),
        impressionsViews: toBigIntInput(e.impressions_views),
        isDeleted: false,
        updatedAt: new Date(),
        updatedBy: options.userId,
      };
      // Prisma's compound-unique WhereUniqueInput rejects a literal null
      // for a nullable member of the key at runtime ("Argument adChannel
      // must not be null") — it can't be used here at all, since
      // adChannel is null for every non-ads category. find-then-
      // create/update by id instead, same as the two live-session upserts
      // (affiliate's key has the same problem via creatorId).
      const findExisting = () =>
        this.prisma.dailySalesEntry.findFirst({
          where: {
            brandId,
            entryDate,
            platform,
            category,
            adChannel: adChannel ?? null,
          },
        });
      const { wasCreate, wasChanged, existingId } = await findThenWrite(
        findExisting,
        () =>
          this.prisma.dailySalesEntry.create({
            data: {
              brandId,
              entryDate,
              platform,
              category,
              adChannel,
              createdAt: new Date(),
              ...data,
            },
          }),
        async (existing, dryRun) => {
          if (!hasRealChanges(existing, data)) return false;
          if (!dryRun) {
            await this.prisma.dailySalesEntry.update({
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

  // Non-deleted rows for this brand, inside the caller-supplied scope,
  // that this upload's upsert pass never touched (`seenIds`). Takes
  // `brand` (the code), not `brandId`, and resolves it internally — same
  // calling convention as upsertDailySales, so callers (e.g.
  // ImporterService, which never touches Prisma directly) don't need a
  // separate way to resolve a brand id first. An unresolvable brand
  // returns no candidates rather than throwing.
  async findDailySalesDeletionCandidates(
    brand: string,
    scope: DateScope,
    seenIds: (number | bigint)[],
  ): Promise<DeletionCandidate[]> {
    const brandId = await resolveBrandId(this.prisma, this.logger, brand);
    if (brandId === null) return [];
    const rows = await this.prisma.dailySalesEntry.findMany({
      where: {
        brandId,
        isDeleted: false,
        entryDate: { gte: scope.from, lte: scope.to },
        id: { notIn: seenIds.map((id) => BigInt(id)) },
      },
    });
    return rows.map((r) => ({
      id: r.id.toString(),
      summary: {
        entryDate: r.entryDate.toISOString().slice(0, 10),
        platform: r.platform,
        category: r.category,
        adChannel: r.adChannel,
      },
    }));
  }

  // Applied only after the caller (ImporterService, on /import/commit)
  // has the user's explicit per-table confirmation that this upload is
  // complete for the given scope — never inferred automatically. A
  // single updateMany, atomic at the Postgres statement level; the WHERE
  // already excludes rows that are isDeleted=true, so re-running the
  // same commit is idempotent (retry-safe).
  async softDeleteDailySales(ids: string[], userId: string): Promise<number> {
    if (ids.length === 0) return 0;
    const { count } = await this.prisma.dailySalesEntry.updateMany({
      where: { id: { in: ids.map((id) => BigInt(id)) }, isDeleted: false },
      data: { isDeleted: true, updatedBy: userId, updatedAt: new Date() },
    });
    return count;
  }
}
