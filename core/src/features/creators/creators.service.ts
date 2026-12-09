import { Injectable } from '@nestjs/common';
import { PaginatedResult } from '../../common/dto/paginated-result.dto.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';

export type CreatorTier = 'nano' | 'micro' | 'mid' | 'macro' | 'mega';

// Mirrors jsw-kol-backend/core's kols.constants.ts KOL_TIER_RANGES (same
// thresholds the old kol-client's computeKolTier used) — never stored,
// computed live from followerCount same as before. One row here = one
// person on one platform (schema's own note), so there's no multi-social
// sum to do — followerCount is already the right number.
const TIER_RANGES: Record<CreatorTier, { gte?: number; lt?: number }> = {
  nano: { lt: 10_000 },
  micro: { gte: 10_000, lt: 50_000 },
  mid: { gte: 50_000, lt: 500_000 },
  macro: { gte: 500_000, lt: 1_000_000 },
  mega: { gte: 1_000_000 },
};

function computeTier(followerCount: number | null): CreatorTier | null {
  if (followerCount === null) return null;
  const tier = (Object.keys(TIER_RANGES) as CreatorTier[]).find((key) => {
    const range = TIER_RANGES[key];
    return (
      (range.gte === undefined || followerCount >= range.gte) &&
      (range.lt === undefined || followerCount < range.lt)
    );
  });
  return tier ?? 'mega';
}

export interface CreatorCampaignDto {
  brand: string;
  picName: string | null;
  isActive: boolean;
}

export interface CreatorDto {
  id: number;
  accountName: string;
  platform: string;
  followerCount: number | null;
  tier: CreatorTier | null;
  note: string | null;
  isActive: boolean;
  // Array, not a single `pic` field — a creator can run campaigns for
  // several brands at once (real data: ~7% of creators have 2+), each
  // with its own PIC. Flattening to one field would silently drop that.
  campaigns: CreatorCampaignDto[];
}

// List/View only — populated entirely by the Excel importer
// (creators-upsert.service.ts), no manual create/edit flow (no more
// Add-KOL-via-search now that kol-client/ is gone — see this module's
// own comment for why).
@Injectable()
export class CreatorsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(params: {
    platform?: string;
    accountName?: string;
    isActive?: string;
    page: number;
    limit: number;
  }): Promise<PaginatedResult<CreatorDto>> {
    const where: Prisma.CreatorWhereInput = {};
    if (params.platform) where.platform = params.platform;
    if (params.accountName) {
      where.accountName = { contains: params.accountName, mode: 'insensitive' };
    }
    if (params.isActive !== undefined) where.isActive = params.isActive === 'true';

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.creator.findMany({
      where,
      include: {
        brandCampaigns: {
          include: { brand: { select: { code: true } } },
        },
      },
      // id tiebreak keeps page boundaries stable when accountName ties.
      orderBy: [{ accountName: 'asc' }, { id: 'asc' }],
      skip: (params.page - 1) * params.limit,
      take: params.limit,
    }),
      this.prisma.creator.count({ where }),
    ]);

    const data = rows.map((r) => ({
      id: r.id,
      accountName: r.accountName,
      platform: r.platform,
      followerCount: r.followerCount,
      tier: computeTier(r.followerCount),
      note: r.note,
      isActive: r.isActive,
      campaigns: r.brandCampaigns.map((c) => ({
        brand: c.brand.code,
        picName: c.picName,
        isActive: c.isActive,
      })),
    }));
    return new PaginatedResult(data, total, params.page, params.limit);
  }
}
