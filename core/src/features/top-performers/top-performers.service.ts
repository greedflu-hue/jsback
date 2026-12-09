import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service.js';

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

export interface TopKolMonthDto {
  month: string; // "Jan".."Dec"
  cost: number;
  impressions: number;
  comments: number;
  saves: number;
  shares: number;
  // 0 when cost or impressions is 0, not NaN/Infinity.
  cpv: number;
}

export interface TopKolDto {
  rank: number;
  creator: string; // Creator.accountName
  totalGmv: number; // the ranking criterion — not shown as its own table
  // column on the frontend (which has no GMV column at all for this
  // view), just what decided who made the top 3.
  months: TopKolMonthDto[];
}

export interface TopContentDto {
  rank: number;
  link: string | null;
  contentPillar: string | null;
  postDate: string;
  views: number;
  comments: number;
  saves: number;
  shares: number;
  // 0 when views is 0, not NaN/Infinity.
  viewToSavePct: number;
  hasAds: boolean;
}

@Injectable()
export class TopPerformersService {
  constructor(private readonly prisma: PrismaService) {}

  // Ranks creators by total yearly GMV (entryType='paid'|'barter'), then
  // returns each of the top 3's own 12-month cost/engagement trend — GMV
  // itself never appears in the frontend table, it's only how the three
  // creators got picked.
  async getTopKols(
    brandCode: string,
    entryType: 'paid' | 'barter',
    yearParam?: number,
  ): Promise<{
    brand: string;
    entryType: string;
    year: number;
    kols: TopKolDto[];
  }> {
    const brand = await this.prisma.brand.findUnique({
      where: { code: brandCode },
    });
    if (!brand)
      throw new BadRequestException(`Unknown brand code: ${brandCode}`);

    const year = yearParam ?? new Date().getFullYear();
    const yearStart = new Date(Date.UTC(year, 0, 1));
    const yearEndExclusive = new Date(Date.UTC(year + 1, 0, 1));

    const entries = await this.prisma.kolPerformanceEntry.findMany({
      where: {
        isDeleted: false,
        entryType: entryType,
        periodMonth: { gte: yearStart, lt: yearEndExclusive },
        campaign: { brandId: brand.id },
      },
      select: {
        periodMonth: true,
        rateCard: true,
        productWriteOffCost: true,
        impressions: true,
        comments: true,
        saves: true,
        shares: true,
        gmv: true,
        shipments: {
          where: { isDeleted: false },
          select: { productCost: true },
        },
        campaign: {
          select: {
            creatorId: true,
            creator: { select: { accountName: true } },
          },
        },
      },
    });

    // One bucket per creator — rows are already scoped to a single brand,
    // and CreatorBrandCampaign is unique per (creatorId, brandId), so a
    // creator has at most one row per month here regardless.
    const byCreator = new Map<
      number,
      {
        accountName: string;
        totalGmv: number;
        byMonth: Map<number, TopKolMonthDto>;
      }
    >();

    for (const e of entries) {
      const creatorId = e.campaign.creatorId;
      if (!byCreator.has(creatorId)) {
        byCreator.set(creatorId, {
          accountName: e.campaign.creator.accountName,
          totalGmv: 0,
          byMonth: new Map(),
        });
      }
      const bucket = byCreator.get(creatorId)!;
      bucket.totalGmv += e.gmv ? Number(e.gmv) : 0;

      if (!e.periodMonth) continue;
      const monthIndex = e.periodMonth.getUTCMonth();
      const shipmentCost = e.shipments[0]?.productCost;
      const cost =
        entryType === 'paid'
          ? e.rateCard
            ? Number(e.rateCard)
            : 0
          : shipmentCost
            ? Number(shipmentCost)
            : e.productWriteOffCost
              ? Number(e.productWriteOffCost)
              : 0;
      const impressions = e.impressions ? Number(e.impressions) : 0;
      bucket.byMonth.set(monthIndex, {
        month: MONTHS[monthIndex],
        cost,
        impressions,
        comments: e.comments ?? 0,
        saves: e.saves ?? 0,
        shares: e.shares ?? 0,
        cpv: cost > 0 && impressions > 0 ? (cost / impressions) * 1000 : 0,
      });
    }

    const topThree = [...byCreator.values()]
      .sort((a, b) => b.totalGmv - a.totalGmv)
      .slice(0, 3);

    const kols: TopKolDto[] = topThree.map((c, idx) => ({
      rank: idx + 1,
      creator: c.accountName,
      totalGmv: c.totalGmv,
      months: MONTHS.map((month, i) => c.byMonth.get(i) ?? emptyMonth(month)),
    }));

    return { brand: brand.code, entryType, year, kols };
  }

  // Ranks individual posts by views within the window — a single post
  // happened on one day, so (unlike KOLs above) there's no 12-month trend
  // to show per item, just the top 3 posts themselves.
  async getTopContent(
    brandCode: string,
    contentType: 'video' | 'post',
    startDateParam?: string,
    endDateParam?: string,
  ): Promise<{ brand: string; contentType: string; items: TopContentDto[] }> {
    const brand = await this.prisma.brand.findUnique({
      where: { code: brandCode },
    });
    if (!brand)
      throw new BadRequestException(`Unknown brand code: ${brandCode}`);

    const year = new Date().getFullYear();
    const startDate = startDateParam ?? `${year}-01-01`;
    const endDate = endDateParam ?? `${year}-12-31`;

    const posts = await this.prisma.contentPost.findMany({
      where: {
        isDeleted: false,
        brandId: brand.id,
        contentType: contentType,
        postDate: { gte: new Date(startDate), lte: new Date(endDate) },
        // Postgres sorts NULL as the highest value, so DESC without this
        // would put posts with no view data at all ahead of every real
        // number — excluding them is both the fix and the correct
        // behavior (a post nobody has measured yet can't be "top").
        views: { not: null },
      },
      orderBy: { views: 'desc' },
      take: 3,
      select: {
        postLink: true,
        contentPillar: true,
        postDate: true,
        views: true,
        comments: true,
        saves: true,
        shares: true,
        hasAds: true,
      },
    });

    const items: TopContentDto[] = posts.map((p, idx) => {
      const views = p.views ? Number(p.views) : 0;
      const saves = p.saves ?? 0;
      return {
        rank: idx + 1,
        link: p.postLink,
        contentPillar: p.contentPillar,
        postDate: p.postDate.toISOString().slice(0, 10),
        views,
        comments: p.comments ?? 0,
        saves,
        shares: p.shares ?? 0,
        viewToSavePct: views > 0 ? (saves / views) * 100 : 0,
        hasAds: p.hasAds,
      };
    });

    return { brand: brand.code, contentType, items };
  }
}

function emptyMonth(month: string): TopKolMonthDto {
  return {
    month,
    cost: 0,
    impressions: 0,
    comments: 0,
    saves: 0,
    shares: 0,
    cpv: 0,
  };
}
