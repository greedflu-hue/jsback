import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service.js';

// Same rollup-ad-channel exclusion as daily-sales.service.ts's own
// ROLLUP_AD_CHANNELS — duplicated with a cross-reference comment rather
// than imported, same tradeoff as today-focus.service.ts.
const ROLLUP_AD_CHANNELS = new Set(['shopee_total', 'tiktok_total']);

export interface MonthlyReportRowDto {
  periodMonth: string; // YYYY-MM-01
  overallSales: number;
  onlineSales: number;
  offlineSales: number;
  shopeeSales: number;
  lazadaSales: number;
  tiktokSales: number;
  // null when that platform had no ads expense that month — distinct from
  // a real 0 (spent money, zero return). Same reasoning as
  // DashboardBrandRowDto.adsRoas in dashboard-overview.service.ts.
  roasShopee: number | null;
  roasLazada: number | null;
  roasTiktok: number | null;
  roasMeta: number | null;
  mcCost: number;
  officialLive: number;
  // ROI formula still unconfirmed with Marketing — always null, see
  // monthly-report.module.ts's own comment.
  officialRoi: null;
  unpaidShopee: number;
  unpaidTiktok: number;
  // Same affiliate_live_sessions rows as unpaidShopee/unpaidTiktok above,
  // just summed across every platform instead of split — for the
  // Monthly Report page's separate "Performance" view, whose metric list
  // wants paid/unpaid affiliate as one combined figure each rather than
  // broken out by platform.
  unpaidAffiliate: number;
  paidAffiliate: number;
  paidCost: number;
  paidRoi: null;
  paidGmv: number;
}

interface MonthBucket {
  overallSales: number;
  onlineSales: number;
  offlineSales: number;
  shopeeSales: number;
  lazadaSales: number;
  tiktokSales: number;
  adsGmvByPlatform: Record<string, number>;
  adsExpenseByPlatform: Record<string, number>;
  mcCost: number;
  officialLive: number;
  unpaidShopee: number;
  unpaidTiktok: number;
  unpaidAffiliate: number;
  paidAffiliate: number;
  paidCost: number;
  paidGmv: number;
}

function emptyBucket(): MonthBucket {
  return {
    overallSales: 0,
    onlineSales: 0,
    offlineSales: 0,
    shopeeSales: 0,
    lazadaSales: 0,
    tiktokSales: 0,
    adsGmvByPlatform: {},
    adsExpenseByPlatform: {},
    mcCost: 0,
    officialLive: 0,
    unpaidShopee: 0,
    unpaidTiktok: 0,
    unpaidAffiliate: 0,
    paidAffiliate: 0,
    paidCost: 0,
    paidGmv: 0,
  };
}

@Injectable()
export class MonthlyReportService {
  constructor(private readonly prisma: PrismaService) {}

  async getReport(
    brandCode: string,
    endMonthParam?: string,
  ): Promise<{
    brand: string;
    months: MonthlyReportRowDto[];
    // Same 12 months as `months`, each shifted back exactly one year — for
    // the GMV Trend chart's YoY overlay line. Index-aligned with `months`
    // (previousYearMonths[i] is months[i] minus 12 months), not a second
    // trailing-12-months window, so it lines up month-for-month even
    // though the two arrays can span different calendar years.
    previousYearMonths: MonthlyReportRowDto[];
  }> {
    const brand = await this.prisma.brand.findUnique({
      where: { code: brandCode },
    });
    if (!brand)
      throw new BadRequestException(`Unknown brand code: ${brandCode}`);

    const endMonth = endMonthParam ?? new Date().toISOString().slice(0, 7);
    const months = last12MonthKeys(endMonth);
    const yoyMonths = months.map((m) => shiftMonthKey(m, -12));
    const allMonths = [...yoyMonths, ...months];
    const rangeStart = new Date(`${allMonths[0]}-01T00:00:00Z`);
    const rangeEndExclusive = addMonths(`${endMonth}-01`, 1);

    const buckets = new Map<string, MonthBucket>();
    for (const m of allMonths) buckets.set(m, emptyBucket());

    const [salesEntries, officialSessions, affiliateSessions, kolEntries] =
      await Promise.all([
        this.prisma.dailySalesEntry.findMany({
          where: {
            brandId: brand.id,
            isDeleted: false,
            entryDate: { gte: rangeStart, lt: new Date(rangeEndExclusive) },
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
            status: 'completed',
            entryDate: { gte: rangeStart, lt: new Date(rangeEndExclusive) },
          },
          select: { entryDate: true, revenue: true, mcCost: true },
        }),
        this.prisma.affiliateLiveSession.findMany({
          where: {
            brandId: brand.id,
            isDeleted: false,
            status: 'completed',
            entryDate: { gte: rangeStart, lt: new Date(rangeEndExclusive) },
          },
          select: {
            entryDate: true,
            platform: true,
            isPaid: true,
            revenue: true,
          },
        }),
        this.prisma.kolPerformanceEntry.findMany({
          where: {
            isDeleted: false,
            entryType: 'paid',
            periodMonth: { gte: rangeStart, lt: new Date(rangeEndExclusive) },
            campaign: { brandId: brand.id },
          },
          select: { periodMonth: true, rateCard: true, gmv: true },
        }),
      ]);

    for (const e of salesEntries) {
      const key = monthKey(e.entryDate);
      const bucket = buckets.get(key);
      if (!bucket) continue;
      const revenue = e.revenue ? Number(e.revenue) : 0;
      const expense = e.expense ? Number(e.expense) : 0;

      if (e.category === 'ads') {
        if (e.adChannel && ROLLUP_AD_CHANNELS.has(e.adChannel)) continue;
        bucket.adsGmvByPlatform[e.platform] =
          (bucket.adsGmvByPlatform[e.platform] ?? 0) + revenue;
        bucket.adsExpenseByPlatform[e.platform] =
          (bucket.adsExpenseByPlatform[e.platform] ?? 0) + expense;
        continue;
      }

      bucket.overallSales += revenue;
      if (e.platform === 'offline') bucket.offlineSales += revenue;
      else bucket.onlineSales += revenue;
      if (e.platform === 'shopee') bucket.shopeeSales += revenue;
      else if (e.platform === 'lazada') bucket.lazadaSales += revenue;
      else if (e.platform === 'tiktok') bucket.tiktokSales += revenue;
    }

    for (const s of officialSessions) {
      const bucket = buckets.get(monthKey(s.entryDate));
      if (!bucket) continue;
      bucket.officialLive += s.revenue ? Number(s.revenue) : 0;
      bucket.mcCost += s.mcCost ? Number(s.mcCost) : 0;
    }

    for (const s of affiliateSessions) {
      const bucket = buckets.get(monthKey(s.entryDate));
      if (!bucket) continue;
      const revenue = s.revenue ? Number(s.revenue) : 0;
      if (s.isPaid) {
        bucket.paidAffiliate += revenue;
        continue;
      }
      bucket.unpaidAffiliate += revenue;
      if (s.platform === 'shopee') bucket.unpaidShopee += revenue;
      else if (s.platform === 'tiktok') bucket.unpaidTiktok += revenue;
    }

    for (const k of kolEntries) {
      if (!k.periodMonth) continue;
      const bucket = buckets.get(monthKey(k.periodMonth));
      if (!bucket) continue;
      bucket.paidCost += k.rateCard ? Number(k.rateCard) : 0;
      bucket.paidGmv += k.gmv ? Number(k.gmv) : 0;
    }

    const rows = months.map((m) => toRow(m, buckets.get(m)!));
    const previousYearRows = yoyMonths.map((m) => toRow(m, buckets.get(m)!));
    return {
      brand: brand.code,
      months: rows,
      previousYearMonths: previousYearRows,
    };
  }
}

function toRow(monthKeyStr: string, b: MonthBucket): MonthlyReportRowDto {
  const roas = (platform: string): number | null => {
    const expense = b.adsExpenseByPlatform[platform] ?? 0;
    const gmv = b.adsGmvByPlatform[platform] ?? 0;
    return expense > 0 ? gmv / expense : null;
  };

  return {
    periodMonth: `${monthKeyStr}-01`,
    overallSales: b.overallSales,
    onlineSales: b.onlineSales,
    offlineSales: b.offlineSales,
    shopeeSales: b.shopeeSales,
    lazadaSales: b.lazadaSales,
    tiktokSales: b.tiktokSales,
    roasShopee: roas('shopee'),
    roasLazada: roas('lazada'),
    roasTiktok: roas('tiktok'),
    roasMeta: roas('meta'),
    mcCost: b.mcCost,
    officialLive: b.officialLive,
    officialRoi: null,
    unpaidShopee: b.unpaidShopee,
    unpaidTiktok: b.unpaidTiktok,
    unpaidAffiliate: b.unpaidAffiliate,
    paidAffiliate: b.paidAffiliate,
    paidCost: b.paidCost,
    paidRoi: null,
    paidGmv: b.paidGmv,
  };
}

function monthKey(d: Date): string {
  return d.toISOString().slice(0, 7);
}

// 12 "YYYY-MM" keys ending at endMonth, oldest first.
function last12MonthKeys(endMonth: string): string[] {
  const keys: string[] = [];
  let cursor = `${endMonth}-01`;
  for (let i = 0; i < 12; i++) {
    keys.unshift(cursor.slice(0, 7));
    cursor = addMonths(cursor, -1);
  }
  return keys;
}

function addMonths(dateStr: string, delta: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + delta, 1))
    .toISOString()
    .slice(0, 10);
}

// "2026-09" shifted by delta months, e.g. shiftMonthKey("2026-09", -12) ===
// "2025-09" — thin wrapper around addMonths for plain "YYYY-MM" keys.
function shiftMonthKey(monthKeyStr: string, delta: number): string {
  return addMonths(`${monthKeyStr}-01`, delta).slice(0, 7);
}
