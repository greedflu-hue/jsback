import { Injectable } from '@nestjs/common';
import { PaginatedResult } from '../../common/dto/paginated-result.dto.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { addDays } from '../../common/date.util.js';

// shopee_total / tiktok_total are rollups of their own platform's other ad
// channels, NOT independent spend — confirmed against real RDL data
// (2026-08-18): shopee_total revenue (42,887) exactly equals shopee_cpc +
// shopee_search_brand + shopee_live summed (29,162 + 10,860 + 2,865).
// Summing every ad_channel indiscriminately double-counts these two, the
// same way "Total (Ads)" is excluded elsewhere in this codebase (see
// daily-sales-parser.ts's ROLLUP_AD_CHANNEL_LABELS) — this is that same
// rollup problem, just scoped to one platform instead of all of them.
const ROLLUP_AD_CHANNELS = new Set(['shopee_total', 'tiktok_total']);

// Mirrors jsw-dashboard-frontend's DailySalesBreakdown (shared/api/daily-sales.ts)
// field-for-field — one of these per non-rollup AdChannelCode, plus the
// basket/official_live/affiliate_live split by platform.
export interface DailySalesBreakdownDto {
  shopeeNormal: number;
  lazadaNormal: number;
  tiktokNormal: number;
  shopeeOfficialLive: number;
  shopeeAffiliateLive: number;
  lazadaOfficialLive: number;
  lazadaAffiliateLive: number;
  tiktokOfficialLive: number;
  tiktokAffiliateLive: number;
  // Revenue the sheet's typed platform totals include but its basket/live
  // columns don't (can be negative) — keeps the sections summing to the
  // list's GMV. Thaimart has no columns of its own, so all of it lands in
  // `thaimart`; `unallocated` is the same gap on every other platform.
  unallocated: number;
  thaimart: number;
  metaCpasExpense: number;
  metaCpasGmv: number;
  metaAwarenessExpense: number;
  metaAwarenessImpr: number;
  shopeeAdsTotalExpense: number;
  shopeeAdsTotalGmv: number;
  shopeeAdsCpcExpense: number;
  shopeeAdsCpcGmv: number;
  shopeeAdsSearchExpense: number;
  shopeeAdsSearchGmv: number;
  shopeeAdsLiveExpense: number;
  shopeeAdsLiveGmv: number;
  lazadaAdsExpense: number;
  lazadaAdsGmv: number;
  tiktokAdsTotalExpense: number;
  tiktokAdsTotalGmv: number;
  tiktokAdsAwarenessExpense: number;
  tiktokAdsAwarenessImpr: number;
  tiktokAdsGmvMaxExpense: number;
  tiktokAdsGmvMaxGmv: number;
  tiktokAdsLiveGmvMaxExpense: number;
  tiktokAdsLiveGmvMaxGmv: number;
  // What a platform's "Total Result" holds beyond its per-channel columns
  // (all of it when the sheet only fills in the total) — counted in the
  // day's ads totals, so these keep the channel rows adding up to them.
  shopeeAdsOtherExpense: number;
  shopeeAdsOtherGmv: number;
  tiktokAdsOtherExpense: number;
  tiktokAdsOtherGmv: number;
}

export interface DailySalesGroup {
  brand: string;
  date: string; // YYYY-MM-DD
  // Latest edit among that day's rows (one group = many rows).
  updatedBy: string | null;
  updatedAt: string | null;
  // gmv = actual sales (basket + official_live + affiliate_live revenue).
  // adsGmv/adsExpense are the ads category's own revenue/expense (leaf
  // channels only — see ROLLUP_AD_CHANNELS) — kept separate from gmv
  // rather than summed into it, since ads revenue (Purchase Rev.) is an
  // attribution figure, not additional sales on top of the basket/live
  // totals. ROAS = adsGmv / adsExpense, computed here rather than stored
  // — same "never store what's derivable" rule the design doc uses
  // everywhere else (see schema.dbml's ROAS/CPV notes).
  gmv: number;
  adsGmv: number;
  adsExpense: number;
}

@Injectable()
export class DailySalesService {
  constructor(private readonly prisma: PrismaService) {}

  async listGroupedByBrandAndDate(params: {
    brandCode?: string;
    startDate?: string;
    endDate?: string;
    page: number;
    limit: number;
  }): Promise<PaginatedResult<DailySalesGroup>> {
    const where: Prisma.DailySalesEntryWhereInput = { isDeleted: false };
    if (params.brandCode) where.brand = { code: params.brandCode };
    if (params.startDate || params.endDate) {
      where.entryDate = {};
      if (params.startDate) where.entryDate.gte = new Date(params.startDate);
      if (params.endDate) where.entryDate.lte = new Date(params.endDate);
    }

    const rows = await this.prisma.dailySalesEntry.findMany({
      where,
      include: {
        brand: { select: { code: true } },
        updater: { select: { fullName: true } },
      },
      orderBy: { entryDate: 'desc' },
    });

    const groups = new Map<string, DailySalesGroup>();
    for (const r of rows) {
      const dateKey = r.entryDate.toISOString().slice(0, 10);
      const key = `${r.brand.code}|${dateKey}`;
      let g = groups.get(key);
      if (!g) {
        g = { brand: r.brand.code, date: dateKey, updatedBy: null, updatedAt: null, gmv: 0, adsGmv: 0, adsExpense: 0 };
        groups.set(key, g);
      }
      const editedAt = r.updatedAt ? r.updatedAt.toISOString() : null;
      if (editedAt && (!g.updatedAt || editedAt > g.updatedAt)) {
        g.updatedAt = editedAt;
        g.updatedBy = r.updater?.fullName ?? null;
      }
      const revenue = r.revenue ? Number(r.revenue) : 0;
      const expense = r.expense ? Number(r.expense) : 0;
      if (r.category === 'ads') {
        if (r.adChannel && ROLLUP_AD_CHANNELS.has(r.adChannel)) continue;
        g.adsGmv += revenue;
        g.adsExpense += expense;
      } else {
        g.gmv += revenue;
      }
    }

    // A day with no rows yet (not filled in) still shows, as zeros, once it
    // is today or earlier — from each brand's first entry up to today (or
    // endDate if earlier). Future days stay hidden.
    const today = new Date().toISOString().slice(0, 10);
    const firstByBrand = await this.prisma.dailySalesEntry.groupBy({
      by: ['brandId'],
      where: { isDeleted: false, ...(params.brandCode ? { brand: { code: params.brandCode } } : {}) },
      _min: { entryDate: true },
    });
    const brandCodes = new Map(
      (
        await this.prisma.brand.findMany({
          where: { id: { in: firstByBrand.map((f) => f.brandId) } },
          select: { id: true, code: true },
        })
      ).map((b) => [b.id, b.code]),
    );
    for (const f of firstByBrand) {
      const code = brandCodes.get(f.brandId);
      if (!code || !f._min.entryDate) continue;
      const first = f._min.entryDate.toISOString().slice(0, 10);
      const start = params.startDate?.slice(0, 10);
      const end = params.endDate?.slice(0, 10);
      let from = start && start > first ? start : first;
      const to = end && end < today ? end : today;
      for (; from <= to; from = addDays(from, 1)) {
        const key = `${code}|${from}`;
        if (!groups.has(key)) {
          groups.set(key, { brand: code, date: from, updatedBy: null, updatedAt: null, gmv: 0, adsGmv: 0, adsExpense: 0 });
        }
      }
    }

    // ponytail: groups are aggregated in memory, so this still loads every
    // matching row and only the response is paged; move to a DB groupBy if
    // the row count gets large.
    const sorted = [...groups.values()].sort(
      (a, b) => b.date.localeCompare(a.date) || a.brand.localeCompare(b.brand),
    );
    const start = (params.page - 1) * params.limit;
    return new PaginatedResult(
      sorted.slice(start, start + params.limit),
      sorted.length,
      params.page,
      params.limit,
    );
  }

  // Ungrouped version of the same rows listGroupedByBrandAndDate sums away —
  // one brand+date at a time, split out by platform/category/ad_channel for
  // the View Entry modal's breakdown sections.
  async getBreakdown(params: { brandCode: string; date: string }): Promise<DailySalesBreakdownDto> {
    const result: DailySalesBreakdownDto = {
      shopeeNormal: 0,
      lazadaNormal: 0,
      tiktokNormal: 0,
      shopeeOfficialLive: 0,
      shopeeAffiliateLive: 0,
      lazadaOfficialLive: 0,
      lazadaAffiliateLive: 0,
      tiktokOfficialLive: 0,
      tiktokAffiliateLive: 0,
      unallocated: 0,
      thaimart: 0,
      metaCpasExpense: 0,
      metaCpasGmv: 0,
      metaAwarenessExpense: 0,
      metaAwarenessImpr: 0,
      shopeeAdsTotalExpense: 0,
      shopeeAdsTotalGmv: 0,
      shopeeAdsCpcExpense: 0,
      shopeeAdsCpcGmv: 0,
      shopeeAdsSearchExpense: 0,
      shopeeAdsSearchGmv: 0,
      shopeeAdsLiveExpense: 0,
      shopeeAdsLiveGmv: 0,
      lazadaAdsExpense: 0,
      lazadaAdsGmv: 0,
      tiktokAdsTotalExpense: 0,
      tiktokAdsTotalGmv: 0,
      tiktokAdsAwarenessExpense: 0,
      tiktokAdsAwarenessImpr: 0,
      tiktokAdsGmvMaxExpense: 0,
      tiktokAdsGmvMaxGmv: 0,
      tiktokAdsLiveGmvMaxExpense: 0,
      tiktokAdsLiveGmvMaxGmv: 0,
      shopeeAdsOtherExpense: 0,
      shopeeAdsOtherGmv: 0,
      tiktokAdsOtherExpense: 0,
      tiktokAdsOtherGmv: 0,
    };

    const rows = await this.prisma.dailySalesEntry.findMany({
      where: {
        isDeleted: false,
        brand: { code: params.brandCode },
        entryDate: new Date(params.date),
      },
    });

    for (const r of rows) {
      const revenue = r.revenue ? Number(r.revenue) : 0;
      const expense = r.expense ? Number(r.expense) : 0;
      const impr = r.impressionsViews !== null ? Number(r.impressionsViews) : 0;

      if (r.category === 'basket') {
        if (r.platform === 'shopee') result.shopeeNormal += revenue;
        else if (r.platform === 'lazada') result.lazadaNormal += revenue;
        else if (r.platform === 'tiktok') result.tiktokNormal += revenue;
      } else if (r.category === 'official_live') {
        if (r.platform === 'shopee') result.shopeeOfficialLive += revenue;
        else if (r.platform === 'lazada') result.lazadaOfficialLive += revenue;
        else if (r.platform === 'tiktok') result.tiktokOfficialLive += revenue;
      } else if (r.category === 'affiliate_live') {
        if (r.platform === 'shopee') result.shopeeAffiliateLive += revenue;
        else if (r.platform === 'lazada') result.lazadaAffiliateLive += revenue;
        else if (r.platform === 'tiktok') result.tiktokAffiliateLive += revenue;
      } else if (r.category === 'unallocated') {
        if (r.platform === 'thaimart') result.thaimart += revenue;
        else result.unallocated += revenue;
      } else if (r.category === 'ads') {
        switch (r.adChannel) {
          case 'meta_cpas':
            result.metaCpasExpense += expense;
            result.metaCpasGmv += revenue;
            break;
          case 'meta_awareness':
            result.metaAwarenessExpense += expense;
            result.metaAwarenessImpr += impr;
            break;
          case 'shopee_total':
            result.shopeeAdsTotalExpense += expense;
            result.shopeeAdsTotalGmv += revenue;
            break;
          case 'shopee_cpc':
            result.shopeeAdsCpcExpense += expense;
            result.shopeeAdsCpcGmv += revenue;
            break;
          case 'shopee_search_brand':
            result.shopeeAdsSearchExpense += expense;
            result.shopeeAdsSearchGmv += revenue;
            break;
          case 'shopee_live':
            result.shopeeAdsLiveExpense += expense;
            result.shopeeAdsLiveGmv += revenue;
            break;
          case 'lazada_ads':
            result.lazadaAdsExpense += expense;
            result.lazadaAdsGmv += revenue;
            break;
          case 'tiktok_total':
            result.tiktokAdsTotalExpense += expense;
            result.tiktokAdsTotalGmv += revenue;
            break;
          case 'tiktok_awareness':
            result.tiktokAdsAwarenessExpense += expense;
            result.tiktokAdsAwarenessImpr += impr;
            break;
          case 'tiktok_gmv_max':
            result.tiktokAdsGmvMaxExpense += expense;
            result.tiktokAdsGmvMaxGmv += revenue;
            break;
          case 'tiktok_live_gmv_max':
            result.tiktokAdsLiveGmvMaxExpense += expense;
            result.tiktokAdsLiveGmvMaxGmv += revenue;
            break;
          case 'shopee_other':
            result.shopeeAdsOtherExpense += expense;
            result.shopeeAdsOtherGmv += revenue;
            break;
          case 'tiktok_other':
            result.tiktokAdsOtherExpense += expense;
            result.tiktokAdsOtherGmv += revenue;
            break;
          default:
            break;
        }
      }
    }

    return result;
  }
}
