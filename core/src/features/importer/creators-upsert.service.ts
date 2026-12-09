import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import {
  emptySummary,
  recordSkip,
  recordBulkSkip,
  IMPORT_CONCURRENCY,
  mapWithConcurrency,
  toIntInput,
  resolveBrandId,
} from './upsert-helpers.js';
import type { UpsertResult, UpsertOptions } from './upsert-helpers.js';
export type { UpsertResult, UpsertOptions } from './upsert-helpers.js';

// ---- creators + creator_brand_campaigns ----
// Not date-scoped (master/identity data, not a periodic log) — always
// returns scope: null and never participates in delete-reconciliation.
// dryRun is still honored for insert/update/unchanged count consistency
// with the other 5 tables' preview, via read-only lookups in place of
// the real .upsert() calls.
@Injectable()
export class CreatorsUpsertService {
  private readonly logger = new Logger(CreatorsUpsertService.name);

  constructor(private readonly prisma: PrismaService) {}

  async upsertCreators(
    brand: string,
    creators: {
      account_name: string;
      platform: string;
      follower_count: string;
      pic_name: string;
      source_row: number;
    }[],
    options: UpsertOptions = {},
  ): Promise<UpsertResult> {
    const dryRun = options.dryRun ?? false;
    const summary = emptySummary();
    const seenIds: (number | bigint)[] = [];
    const brandId = await resolveBrandId(this.prisma, this.logger, brand);
    if (brandId === null) {
      recordBulkSkip(summary, `brand '${brand}' not found`, creators);
      return { ...summary, seenIds, scope: null };
    }

    await mapWithConcurrency(creators, IMPORT_CONCURRENCY, async (c) => {
      if (!c.account_name || !c.platform) {
        recordSkip(
          summary,
          `row for '${c.account_name || '(no account)'}' missing ${!c.account_name ? 'account name' : 'platform'}`,
          c,
        );
        return;
      }
      const identity = {
        accountName_platform: {
          accountName: c.account_name,
          platform: c.platform,
        },
      };
      const creator = dryRun
        ? await this.prisma.creator.findUnique({ where: identity })
        : await this.prisma.creator.upsert({
            where: identity,
            create: {
              accountName: c.account_name,
              platform: c.platform,
              followerCount: toIntInput(c.follower_count) ?? null,
              createdAt: new Date(),
            },
            update: {
              // A later import's follower_count overwrites the stored one
              // whenever it's a real number; a blank leaves it untouched
              // (undefined = no change). No "only if larger" check.
              followerCount: toIntInput(c.follower_count) ?? undefined,
            },
          });
      if (!creator) {
        // dryRun + brand-new creator: the brand link it would get can't be
        // previewed either (it depends on a creator id that doesn't exist
        // yet) — both would simply be created together.
        summary.inserted++;
        return;
      }

      const existingLink = await this.prisma.creatorBrandCampaign.findUnique({
        where: { creatorId_brandId: { creatorId: creator.id, brandId } },
      });
      if (!dryRun) {
        await this.prisma.creatorBrandCampaign.upsert({
          where: { creatorId_brandId: { creatorId: creator.id, brandId } },
          create: {
            creatorId: creator.id,
            brandId,
            picName: c.pic_name || null,
          },
          update: { picName: c.pic_name || undefined },
        });
      }
      seenIds.push(creator.id);
      if (existingLink) summary.updated++;
      else summary.inserted++;
    });
    return { ...summary, seenIds, scope: null };
  }
}
