import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import type { Prisma, KolEntryType } from '../../generated/prisma/client.js';

export interface KolPerformanceEntryDto {
  id: string;
  brand: string;
  creatorAccountName: string;
  creatorPlatform: string;
  entryType: string;
  periodMonth: string | null;
  roundStatus: string | null;
  rateCard: number | null;
  periodPost: string | null;
  periodCode: string | null;
  commissionPct: number | null;
  commissionAmount: number | null;
  adsCost: number | null;
  postLink: string | null;
  hasAds: boolean;
  gencode: string | null;
  impressions: string | null;
  reach: string | null;
  // EQQ/Laka only — one combined total reported instead of separate
  // likes/comments/shares/saves; see the schema's own comment on why.
  engagement: string | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  productWriteOffCost: number | null;
  gmv: number | null;
  bestSellingSku: string | null;
  bestSellingSkuRevenue: number | null;
  // Barter KOLs are compensated in product, not cash — rateCard is always
  // null for them (see kol-performance-upsert.service.ts's entry_type
  // inference), so their real "cost" lives on the linked
  // kol_product_shipments row instead.
  productCost: number | null;
  // Same linked shipment row as productCost — the Product column's value
  // for barter rounds, which have no bestSellingSku of their own.
  productName: string | null;
  updatedBy: string | null;
  updatedAt: string | null;
}

@Injectable()
export class KolPerformanceService {
  constructor(private readonly prisma: PrismaService) {}

  async list(params: {
    brandCode?: string;
    entryType?: string;
    accountName?: string;
    startDate?: string;
    endDate?: string;
  }): Promise<KolPerformanceEntryDto[]> {
    const where: Prisma.KolPerformanceEntryWhereInput = { isDeleted: false };
    if (params.entryType) where.entryType = params.entryType as KolEntryType;
    if (params.brandCode || params.accountName) {
      where.campaign = {
        ...(params.brandCode ? { brand: { code: params.brandCode } } : {}),
        ...(params.accountName
          ? { creator: { accountName: { contains: params.accountName, mode: 'insensitive' } } }
          : {}),
      };
    }
    if (params.startDate || params.endDate) {
      where.periodMonth = {};
      if (params.startDate) where.periodMonth.gte = new Date(params.startDate);
      if (params.endDate) where.periodMonth.lte = new Date(params.endDate);
    }

    const rows = await this.prisma.kolPerformanceEntry.findMany({
      where,
      include: {
        updater: { select: { fullName: true } },
        shipments: { where: { isDeleted: false }, select: { productCost: true, productName: true } },
        campaign: {
          include: {
            brand: { select: { code: true } },
            creator: { select: { accountName: true, platform: true } },
          },
        },
      },
      orderBy: { periodMonth: 'desc' },
    });

    return rows.map((r) => ({
      id: r.id.toString(),
      brand: r.campaign.brand.code,
      creatorAccountName: r.campaign.creator.accountName,
      creatorPlatform: r.campaign.creator.platform,
      entryType: r.entryType,
      periodMonth: r.periodMonth ? r.periodMonth.toISOString().slice(0, 10) : null,
      roundStatus: r.roundStatus,
      rateCard: r.rateCard ? Number(r.rateCard) : null,
      periodPost: r.periodPost ? r.periodPost.toISOString().slice(0, 10) : null,
      periodCode: r.periodCode,
      commissionPct: r.commissionPct ? Number(r.commissionPct) : null,
      commissionAmount: r.commissionAmount ? Number(r.commissionAmount) : null,
      adsCost: r.adsCost ? Number(r.adsCost) : null,
      postLink: r.postLink,
      hasAds: r.hasAds,
      gencode: r.gencode,
      impressions: r.impressions !== null ? r.impressions.toString() : null,
      reach: r.reach !== null ? r.reach.toString() : null,
      engagement: r.engagement !== null ? r.engagement.toString() : null,
      likes: r.likes,
      comments: r.comments,
      shares: r.shares,
      saves: r.saves,
      productWriteOffCost: r.productWriteOffCost ? Number(r.productWriteOffCost) : null,
      gmv: r.gmv ? Number(r.gmv) : null,
      bestSellingSku: r.bestSellingSku,
      bestSellingSkuRevenue: r.bestSellingSkuRevenue ? Number(r.bestSellingSkuRevenue) : null,
      productCost: r.shipments[0]?.productCost ? Number(r.shipments[0].productCost) : null,
      productName: r.shipments[0]?.productName ?? null,
      updatedBy: r.updater?.fullName ?? null,
      updatedAt: r.updatedAt ? r.updatedAt.toISOString() : null,
    }));
  }
}
