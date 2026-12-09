import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import type {
  ContentType,
  ContentPlatformCode,
} from '../../generated/prisma/client.js';
import {
  emptySummary,
  recordBulkSkip,
  computeDateScope,
  IMPORT_CONCURRENCY,
  hasRealChanges,
  findThenWrite,
  mapWithConcurrency,
  toBigIntInput,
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

// ---- content_posts ----
@Injectable()
export class ContentPostsUpsertService {
  private readonly logger = new Logger(ContentPostsUpsertService.name);

  constructor(private readonly prisma: PrismaService) {}

  async upsertContentPosts(
    brand: string,
    posts: {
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
      views: string;
      likes: string;
      comments: string;
      shares: string;
      saves: string;
      views_30d: string;
      likes_30d: string;
      comments_30d: string;
      shares_30d: string;
      saves_30d: string;
      source_row: number;
    }[],
    // The user-facing filename (e.g. "[RDL] Daily & Monthly Sales
    // Report.xlsx"), NOT each row's own source_file — that field holds
    // the temp path the parser was actually run against (a fresh
    // randomized name every upload). Stored on the row for
    // reference, but no longer part of the identity match below (see
    // findExisting's comment) — kept as a parameter anyway since
    // ImporterService already has it handy and the row still records it.
    originalFilename: string,
    options: UpsertOptions = {},
  ): Promise<UpsertResult> {
    const dryRun = options.dryRun ?? false;
    const summary = emptySummary();
    const seenIds: (number | bigint)[] = [];
    const scope = computeDateScope(posts.map((p) => p.post_date));
    const brandId = await resolveBrandId(this.prisma, this.logger, brand);
    if (brandId === null) {
      recordBulkSkip(summary, `brand '${brand}' not found`, posts);
      return { ...summary, seenIds, scope };
    }

    await mapWithConcurrency(posts, IMPORT_CONCURRENCY, async (p) => {
      // A post without a link yet (planned, not posted) has no real-world
      // identity to match a re-upload against — matched by position
      // (source_row, now relative to the brand+date+platform group —
      // see content-posts-parser.ts) instead until it has one.
      //
      // Try the known-link identity FIRST, and only fall back to position
      // when that finds nothing — NOT a blind OR of both (same fix as
      // KolPerformanceUpsertService's findExisting, see its comment for
      // the full reasoning). A blind OR is wrong whenever p.post_link is
      // empty: `{postLink: null}` alone matches ANY row for this brand+
      // date+platform with no link yet, not just this row's own position
      // — confirmed against real data (Laka/Shugar both post more than
      // once on the same day+platform before either has a link), where
      // two different unposted rows collapsed onto the same DB row every
      // re-preview, leaving the other looking like a deleted row that was
      // still very much in the file. The fallback still matters: a row
      // created while still unposted (position-matched) needs to be found
      // again once it finally has a real link, so a by-link search here
      // still falls through to position when it comes up empty (a link
      // this new means no existing row could already have it) — but
      // never as an alternate match for a row that already has a link
      // now, since a blind OR let a linked row's position value
      // accidentally collide with an unrelated unlinked row instead.
      //
      // sourceFile is deliberately NOT part of the position fallback's
      // match (still stored on the row, just not matched on) — 2026-09-15:
      // requiring it broke matching the moment staff renamed/re-templated
      // the upload (every not-yet-linked post in the file stopped matching
      // its own history at once, en masse). Dropping it trades that for a
      // narrower, rare risk: a genuinely different unlinked post landing on
      // the exact same brand+date+platform+position slot a prior, unrelated
      // post used to occupy would silently inherit that old row instead of
      // creating a new one. Same class of tradeoff already accepted for
      // KolPerformanceUpsertService's identical position fallback.
      const findExisting = async () => {
        if (p.post_link) {
          const byLink = await this.prisma.contentPost.findFirst({
            where: {
              brandId,
              postDate: new Date(p.post_date),
              platform: (p.platform || null) as ContentPlatformCode | null,
              postLink: p.post_link,
            },
          });
          if (byLink) return byLink;
        }
        return this.prisma.contentPost.findFirst({
          where: {
            brandId,
            postDate: new Date(p.post_date),
            platform: (p.platform || null) as ContentPlatformCode | null,
            sourceRow: p.source_row,
          },
        });
      };
      const data = {
        campaign: toStrInput(p.campaign),
        contentName: toStrInput(p.content_name),
        contentType: (p.content_type || undefined) as ContentType | undefined,
        contentPillar: toStrInput(p.content_pillar),
        format: toStrInput(p.format),
        postLink: toStrInput(p.post_link),
        status: toStrInput(p.status),
        remarks: toStrInput(p.remarks),
        hasAds: Boolean(p.has_ads),
        views: toBigIntInput(p.views),
        likes: toIntInput(p.likes),
        comments: toIntInput(p.comments),
        shares: toIntInput(p.shares),
        saves: toIntInput(p.saves),
        views30d: toBigIntInput(p.views_30d),
        likes30d: toIntInput(p.likes_30d),
        comments30d: toIntInput(p.comments_30d),
        shares30d: toIntInput(p.shares_30d),
        saves30d: toIntInput(p.saves_30d),
        isDeleted: false,
        updatedAt: new Date(),
        updatedBy: options.userId,
      };
      const { wasCreate, wasChanged, existingId } = await findThenWrite(
        findExisting,
        () =>
          this.prisma.contentPost.create({
            data: {
              brandId,
              postDate: new Date(p.post_date),
              platform: (p.platform || null) as ContentPlatformCode | null,
              sourceFile: originalFilename,
              sourceRow: p.source_row,
              createdAt: new Date(),
              ...data,
            },
          }),
        async (existing, dryRun) => {
          if (!hasRealChanges(existing, data)) return false;
          if (!dryRun) {
            await this.prisma.contentPost.update({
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

  // Same shape/reasoning as DailySalesUpsertService.findDailySalesDeletionCandidates.
  async findContentPostDeletionCandidates(
    brand: string,
    scope: DateScope,
    seenIds: (number | bigint)[],
  ): Promise<DeletionCandidate[]> {
    const brandId = await resolveBrandId(this.prisma, this.logger, brand);
    if (brandId === null) return [];
    const rows = await this.prisma.contentPost.findMany({
      where: {
        brandId,
        isDeleted: false,
        postDate: { gte: scope.from, lte: scope.to },
        id: { notIn: seenIds.map((id) => BigInt(id)) },
      },
    });
    return rows.map((r) => ({
      id: r.id.toString(),
      summary: {
        postDate: r.postDate.toISOString().slice(0, 10),
        contentName: r.contentName,
        platform: r.platform,
        postLink: r.postLink,
      },
    }));
  }

  // See DailySalesUpsertService.softDeleteDailySales for the full
  // reasoning (idempotent, atomic, confirmed-scope-only).
  async softDeleteContentPosts(ids: string[], userId: string): Promise<number> {
    if (ids.length === 0) return 0;
    const { count } = await this.prisma.contentPost.updateMany({
      where: { id: { in: ids.map((id) => BigInt(id)) }, isDeleted: false },
      data: { isDeleted: true, updatedBy: userId, updatedAt: new Date() },
    });
    return count;
  }
}
