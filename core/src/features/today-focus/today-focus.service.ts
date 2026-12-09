import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { sumBy, sumByNullable } from '../../common/sum-by.util.js';
import { toFirstOfMonthIso, addDays } from '../../common/date.util.js';

// Same rollup-ad-channel exclusion as daily-sales.service.ts's own
// ROLLUP_AD_CHANNELS (shopee_total/tiktok_total double-count their own
// platform's other ad channels) — duplicated rather than imported to keep
// this module decoupled from daily-sales/, same tradeoff already made
// elsewhere in this codebase (each feature resolves brand codes itself
// rather than sharing one brand-lookup service, for example).
const ROLLUP_AD_CHANNELS = new Set(['shopee_total', 'tiktok_total']);

export interface TodayFocusBrandDto {
  brand: string;
  mtdRevOnlineActual: number;
  // Null when no monthly_targets row exists for this brand+month yet —
  // not everyone will have set one.
  mtdRevOnlineTarget: number | null;
  mtdRevOfflineActual: number;
  // Total revenue (all platforms, all categories except ads) for the day
  // before `date`.
  yesterdayRev: number;
  mtdAdsGmv: number;
  mtdAdsExpense: number;
  // 0 when mtdAdsExpense is 0, not NaN/Infinity.
  mtdAdsRoas: number;
  affiliateLiveRevToday: number;
  affiliateLiveRevMtd: number;
  officialLiveRevToday: number;
  officialLiveHoursToday: number;
  // Distinct creators with a kol_performance_entries row this month,
  // confirmed formula (Kong, see System_Design_Reference.md) — a creator
  // working 2 rounds in the same month (e.g. paid + barter) counts once.
  kolActual: number;
  kolTarget: number | null;
  // What "budget used" is measured against — MTD ads expense is the only
  // real spend this system tracks, so that's what's compared to
  // mktBudgetPlanned. Not a separately confirmed formula (only the
  // budget figure's *scope* — combined vs KOL-only — was confirmed,
  // 2026-10-01); treat as the most defensible interpretation available,
  // not a signed-off calculation.
  budgetUsedAmount: number;
  budgetPlanned: number | null;
  budgetUsedPct: number | null;
}

export interface TodayFocusSnapshotDto {
  date: string;
  brands: TodayFocusBrandDto[];
  total: TodayFocusBrandDto;
}

export interface TodayFocusDailySeriesDto {
  overallSales: number[];
  onlineSales: number[];
  shopeeSales: number[];
  lazadaSales: number[];
  tiktokSales: number[];
  officialLiveSales: number[];
  affiliateLiveSales: number[];
  roasLazada: number[];
  roasShopee: number[];
  roasMeta: number[];
  roasTiktok: number[];
}

export interface TodayFocusDetailDto {
  brand: string;
  days: string[]; // ISO dates, ascending — index-aligned with every array in `series`
  series: TodayFocusDailySeriesDto;
  // Always for `date` (default today), independent of the days/series
  // range above — one formatted line per live session / promotion
  // running that day. Not a copy of any specific original mock text, just
  // a reasonable rendering of the real fields (platform, time, campaign/
  // discount) — flag to product/design if a specific wording is expected.
  events: string[];
  promotions: string[];
}

@Injectable()
export class TodayFocusService {
  constructor(private readonly prisma: PrismaService) {}

  async getSnapshot(dateParam?: string): Promise<TodayFocusSnapshotDto> {
    const date = dateParam ?? new Date().toISOString().slice(0, 10);
    const monthStartIso = toFirstOfMonthIso(date);
    const monthStart = new Date(monthStartIso);
    const yesterday = addDays(date, -1);
    const rangeStart = monthStartIso < yesterday ? monthStartIso : yesterday;

    const brands = await this.prisma.brand.findMany({
      where: { isArchived: false },
      orderBy: { code: 'asc' },
      select: { id: true, code: true },
    });
    const brandIds = brands.map((b) => b.id);

    const [salesEntries, officialSessions, kolEntries, targets] =
      await Promise.all([
        this.prisma.dailySalesEntry.findMany({
          where: {
            brandId: { in: brandIds },
            isDeleted: false,
            entryDate: { gte: new Date(rangeStart), lte: new Date(date) },
          },
          select: {
            brandId: true,
            entryDate: true,
            platform: true,
            category: true,
            adChannel: true,
            revenue: true,
            expense: true,
          },
        }),
        this.prisma.officialLiveSession.findMany({
          where: {
            brandId: { in: brandIds },
            isDeleted: false,
            entryDate: new Date(date),
          },
          select: { brandId: true, startedAt: true, endedAt: true },
        }),
        this.prisma.kolPerformanceEntry.findMany({
          where: {
            periodMonth: monthStart,
            isDeleted: false,
            campaign: { brandId: { in: brandIds } },
          },
          select: { campaign: { select: { brandId: true, creatorId: true } } },
        }),
        this.prisma.monthlyTarget.findMany({
          where: {
            brandId: { in: brandIds },
            periodMonth: monthStart,
            isDeleted: false,
          },
          select: {
            brandId: true,
            revenueTarget: true,
            kolCountTarget: true,
            mktBudgetPlanned: true,
          },
        }),
      ]);

    const targetByBrand = new Map(targets.map((t) => [t.brandId, t]));

    const kolActualByBrand = new Map<number, Set<number>>();
    for (const e of kolEntries) {
      const { brandId, creatorId } = e.campaign;
      if (creatorId === null) continue;
      if (!kolActualByBrand.has(brandId))
        kolActualByBrand.set(brandId, new Set());
      kolActualByBrand.get(brandId)!.add(creatorId);
    }

    const hoursByBrand = new Map<number, number>();
    for (const s of officialSessions) {
      if (!s.startedAt || !s.endedAt) continue;
      const hours = (s.endedAt.getTime() - s.startedAt.getTime()) / 3_600_000;
      hoursByBrand.set(s.brandId, (hoursByBrand.get(s.brandId) ?? 0) + hours);
    }

    const rows = brands.map((b) =>
      this.buildBrandRow(
        b,
        salesEntries,
        date,
        yesterday,
        targetByBrand.get(b.id),
        kolActualByBrand.get(b.id)?.size ?? 0,
        hoursByBrand.get(b.id) ?? 0,
      ),
    );

    return { date, brands: rows, total: sumRows(rows) };
  }

  // Drill-down behind clicking a brand row in Today's Focus — daily
  // (not MTD-cumulative) series for the chart, plus today's live
  // sessions and promotions as display-ready strings.
  async getDailyDetail(
    brandCode: string,
    params: { startDate?: string; endDate?: string; date?: string },
  ): Promise<TodayFocusDetailDto> {
    const brand = await this.prisma.brand.findUnique({
      where: { code: brandCode },
    });
    if (!brand)
      throw new BadRequestException(`Unknown brand code: ${brandCode}`);

    const date = params.date ?? new Date().toISOString().slice(0, 10);
    const endDate = params.endDate ?? date;
    const startDate = params.startDate ?? toFirstOfMonthIso(endDate);
    const days = dateRange(startDate, endDate);

    const [salesEntries, officialToday, affiliateToday, promosToday] =
      await Promise.all([
        this.prisma.dailySalesEntry.findMany({
          where: {
            brandId: brand.id,
            isDeleted: false,
            entryDate: { gte: new Date(startDate), lte: new Date(endDate) },
          },
          select: {
            entryDate: true,
            platform: true,
            category: true,
            adChannel: true,
            revenue: true,
            expense: true,
          },
        }),
        this.prisma.officialLiveSession.findMany({
          where: {
            brandId: brand.id,
            isDeleted: false,
            status: { not: 'cancelled' },
            entryDate: new Date(date),
          },
          select: { platform: true, campaign: true, startedAt: true },
        }),
        this.prisma.affiliateLiveSession.findMany({
          where: {
            brandId: brand.id,
            isDeleted: false,
            status: { not: 'cancelled' },
            entryDate: new Date(date),
          },
          include: { creator: { select: { accountName: true } } },
        }),
        this.prisma.promotionCampaign.findMany({
          where: {
            brandId: brand.id,
            isDeleted: false,
            promoDate: { lte: new Date(date) },
            OR: [
              { promoDateEnd: { gte: new Date(date) } },
              { promoDateEnd: null, promoDate: new Date(date) },
            ],
          },
        }),
      ]);

    const byDay = new Map<
      string,
      {
        overall: number;
        online: number;
        shopee: number;
        lazada: number;
        tiktok: number;
        officialLive: number;
        affiliateLive: number;
        adsGmv: Record<string, number>;
        adsExpense: Record<string, number>;
      }
    >();
    for (const d of days) {
      byDay.set(d, {
        overall: 0,
        online: 0,
        shopee: 0,
        lazada: 0,
        tiktok: 0,
        officialLive: 0,
        affiliateLive: 0,
        adsGmv: {},
        adsExpense: {},
      });
    }

    for (const e of salesEntries) {
      const key = e.entryDate.toISOString().slice(0, 10);
      const bucket = byDay.get(key);
      if (!bucket) continue;
      const revenue = e.revenue ? Number(e.revenue) : 0;
      const expense = e.expense ? Number(e.expense) : 0;

      if (e.category === 'ads') {
        if (e.adChannel && ROLLUP_AD_CHANNELS.has(e.adChannel)) continue;
        bucket.adsGmv[e.platform] = (bucket.adsGmv[e.platform] ?? 0) + revenue;
        bucket.adsExpense[e.platform] =
          (bucket.adsExpense[e.platform] ?? 0) + expense;
        continue;
      }

      bucket.overall += revenue;
      if (e.platform !== 'offline') bucket.online += revenue;
      if (e.platform === 'shopee') bucket.shopee += revenue;
      else if (e.platform === 'lazada') bucket.lazada += revenue;
      else if (e.platform === 'tiktok') bucket.tiktok += revenue;
      if (e.category === 'official_live') bucket.officialLive += revenue;
      if (e.category === 'affiliate_live') bucket.affiliateLive += revenue;
    }

    const roasFor =
      (platform: string) =>
      (d: string): number => {
        const bucket = byDay.get(d)!;
        const expense = bucket.adsExpense[platform] ?? 0;
        const gmv = bucket.adsGmv[platform] ?? 0;
        return expense > 0 ? gmv / expense : 0;
      };

    const series: TodayFocusDailySeriesDto = {
      overallSales: days.map((d) => byDay.get(d)!.overall),
      onlineSales: days.map((d) => byDay.get(d)!.online),
      shopeeSales: days.map((d) => byDay.get(d)!.shopee),
      lazadaSales: days.map((d) => byDay.get(d)!.lazada),
      tiktokSales: days.map((d) => byDay.get(d)!.tiktok),
      officialLiveSales: days.map((d) => byDay.get(d)!.officialLive),
      affiliateLiveSales: days.map((d) => byDay.get(d)!.affiliateLive),
      roasLazada: days.map(roasFor('lazada')),
      roasShopee: days.map(roasFor('shopee')),
      roasMeta: days.map(roasFor('meta')),
      roasTiktok: days.map(roasFor('tiktok')),
    };

    const events = [
      ...officialToday.map((s) =>
        formatLiveEvent('Official Live', s.platform, s.startedAt, s.campaign),
      ),
      ...affiliateToday.map((s) =>
        formatLiveEvent(
          s.creator?.accountName ?? 'Affiliate Live',
          s.platform,
          s.startedAt,
          s.campaign,
        ),
      ),
    ];
    const promotions = promosToday.map((p) =>
      formatPromotion(p.campaignName, p.discountDetail),
    );

    return { brand: brand.code, days, series, events, promotions };
  }

  private buildBrandRow(
    brand: { id: number; code: string },
    allEntries: {
      brandId: number;
      entryDate: Date;
      platform: string;
      category: string;
      adChannel: string | null;
      revenue: unknown;
      expense: unknown;
    }[],
    date: string,
    yesterday: string,
    target:
      | {
          revenueTarget: unknown;
          kolCountTarget: number | null;
          mktBudgetPlanned: unknown;
        }
      | undefined,
    kolActual: number,
    officialLiveHoursToday: number,
  ): TodayFocusBrandDto {
    const dateIso = date;
    const entries = allEntries.filter((e) => e.brandId === brand.id);

    let mtdRevOnlineActual = 0;
    let mtdRevOfflineActual = 0;
    let mtdAdsGmv = 0;
    let mtdAdsExpense = 0;
    let affiliateLiveRevMtd = 0;
    let affiliateLiveRevToday = 0;
    let officialLiveRevToday = 0;
    let yesterdayRev = 0;

    for (const e of entries) {
      const entryDateIso = e.entryDate.toISOString().slice(0, 10);
      const revenue = e.revenue ? Number(e.revenue) : 0;
      const expense = e.expense ? Number(e.expense) : 0;

      if (e.category === 'ads') {
        if (e.adChannel && ROLLUP_AD_CHANNELS.has(e.adChannel)) continue;
        mtdAdsGmv += revenue;
        mtdAdsExpense += expense;
        continue;
      }

      if (e.platform === 'offline') mtdRevOfflineActual += revenue;
      else mtdRevOnlineActual += revenue;

      if (e.category === 'affiliate_live') {
        affiliateLiveRevMtd += revenue;
        if (entryDateIso === dateIso) affiliateLiveRevToday += revenue;
      }
      if (e.category === 'official_live' && entryDateIso === dateIso) {
        officialLiveRevToday += revenue;
      }
      if (entryDateIso === yesterday) {
        yesterdayRev += revenue;
      }
    }

    const revenueTarget =
      target?.revenueTarget !== undefined && target.revenueTarget !== null
        ? Number(target.revenueTarget)
        : null;
    const mktBudgetPlanned =
      target?.mktBudgetPlanned !== undefined && target.mktBudgetPlanned !== null
        ? Number(target.mktBudgetPlanned)
        : null;
    const kolTarget = target?.kolCountTarget ?? null;

    return {
      brand: brand.code,
      mtdRevOnlineActual,
      mtdRevOnlineTarget: revenueTarget,
      mtdRevOfflineActual,
      yesterdayRev,
      mtdAdsGmv,
      mtdAdsExpense,
      mtdAdsRoas: mtdAdsExpense > 0 ? mtdAdsGmv / mtdAdsExpense : 0,
      affiliateLiveRevToday,
      affiliateLiveRevMtd,
      officialLiveRevToday,
      officialLiveHoursToday,
      kolActual,
      kolTarget,
      budgetUsedAmount: mtdAdsExpense,
      budgetPlanned: mktBudgetPlanned,
      budgetUsedPct:
        mktBudgetPlanned && mktBudgetPlanned > 0
          ? (mtdAdsExpense / mktBudgetPlanned) * 100
          : null,
    };
  }
}

// Inclusive ["YYYY-MM-DD", ...] from start through end, ascending.
function dateRange(start: string, end: string): string[] {
  const days: string[] = [];
  let cursor = start;
  while (cursor <= end) {
    days.push(cursor);
    cursor = addDays(cursor, 1);
  }
  return days;
}

const PLATFORM_LABELS: Record<string, string> = {
  shopee: 'Shopee',
  lazada: 'Lazada',
  tiktok: 'TikTok',
  meta: 'Meta',
  offline: 'Offline',
  unknown: 'Unknown',
};

function formatLiveEvent(
  label: string,
  platform: string,
  startedAt: Date | null,
  campaign: string | null,
): string {
  const platformLabel = PLATFORM_LABELS[platform] ?? platform;
  const time = startedAt
    ? startedAt.toLocaleTimeString('en-US', {
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
        timeZone: 'UTC',
      })
    : 'time TBD';
  const campaignSuffix = campaign ? ` (${campaign})` : '';
  return `${label} @ ${time} (${platformLabel})${campaignSuffix}`;
}

function formatPromotion(
  campaignName: string,
  discountDetail: string | null,
): string {
  return discountDetail ? `${campaignName}: ${discountDetail}` : campaignName;
}

// Total row — sums every actual figure across brands; a target/budget
// field only sums the brands that actually have one set (nulls don't
// contribute 0), and the percentage is recomputed from the summed
// actual/planned rather than averaging each brand's own percentage.
function sumRows(rows: TodayFocusBrandDto[]): TodayFocusBrandDto {
  const sum = (f: (r: TodayFocusBrandDto) => number) => sumBy(rows, f);
  const sumNullable = (f: (r: TodayFocusBrandDto) => number | null) =>
    sumByNullable(rows, f);

  const mtdAdsGmv = sum((r) => r.mtdAdsGmv);
  const mtdAdsExpense = sum((r) => r.mtdAdsExpense);
  const budgetUsedAmount = sum((r) => r.budgetUsedAmount);
  const budgetPlanned = sumNullable((r) => r.budgetPlanned);

  return {
    brand: 'Total',
    mtdRevOnlineActual: sum((r) => r.mtdRevOnlineActual),
    mtdRevOnlineTarget: sumNullable((r) => r.mtdRevOnlineTarget),
    mtdRevOfflineActual: sum((r) => r.mtdRevOfflineActual),
    yesterdayRev: sum((r) => r.yesterdayRev),
    mtdAdsGmv,
    mtdAdsExpense,
    mtdAdsRoas: mtdAdsExpense > 0 ? mtdAdsGmv / mtdAdsExpense : 0,
    affiliateLiveRevToday: sum((r) => r.affiliateLiveRevToday),
    affiliateLiveRevMtd: sum((r) => r.affiliateLiveRevMtd),
    officialLiveRevToday: sum((r) => r.officialLiveRevToday),
    officialLiveHoursToday: sum((r) => r.officialLiveHoursToday),
    kolActual: sum((r) => r.kolActual),
    kolTarget: sumNullable((r) => r.kolTarget),
    budgetUsedAmount,
    budgetPlanned,
    budgetUsedPct:
      budgetPlanned && budgetPlanned > 0
        ? (budgetUsedAmount / budgetPlanned) * 100
        : null,
  };
}
