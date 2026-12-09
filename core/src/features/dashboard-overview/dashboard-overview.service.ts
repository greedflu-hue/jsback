import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { sumBy, sumByNullable } from '../../common/sum-by.util.js';
import { toFirstOfMonthIso, addDays } from '../../common/date.util.js';
import type { DashboardCompareMode } from './dto/get-dashboard-overview.dto.js';

// Same rollup-ad-channel exclusion as today-focus.service.ts's own
// ROLLUP_AD_CHANNELS — duplicated rather than imported, same deliberate
// decoupling already used across this codebase's feature modules.
const ROLLUP_AD_CHANNELS = new Set(['shopee_total', 'tiktok_total']);

export interface DashboardBrandRowDto {
  brand: string;
  revOnlineActual: number;
  // Sum of monthly_targets.revenueTarget across every calendar month the
  // selected range touches (even partially) — null only when NONE of
  // those months has a target row set. Same generalization Today's Focus
  // makes for its own fixed MTD window, just over an arbitrary range.
  revOnlineTarget: number | null;
  revOfflineActual: number;
  adsGmv: number;
  adsExpense: number;
  // null when adsExpense is 0 — "no ads spend at all" is a different
  // situation from "spent money, zero return" (which is a real 0), and
  // collapsing both to 0 made them indistinguishable in the UI and broke
  // Compare's %-diff (0 vs 0 reads as "no change" even when one side is
  // actually "no campaign ran").
  adsRoas: number | null;
  affiliateLiveRev: number;
  officialLiveRev: number;
  officialLiveHours: number;
  // Distinct creators with a kol_performance_entries row in any month the
  // range touches — same caveat as Today's Focus's kolActual: a creator
  // counts once per month they appear in, not scoped to the exact days
  // inside that month the range covers (kol_performance_entries is
  // monthly-grain data, it has no day of its own to filter on).
  kolActual: number;
  kolTarget: number | null;
  budgetUsedAmount: number;
  budgetPlanned: number | null;
  budgetUsedPct: number | null;
}

export interface DashboardCompareDto {
  startDate: string;
  endDate: string;
  brands: DashboardBrandRowDto[];
  total: DashboardBrandRowDto;
}

export interface DashboardOverviewDto {
  startDate: string;
  endDate: string;
  brands: DashboardBrandRowDto[];
  total: DashboardBrandRowDto;
  // Overall (all-brand) ROAS for the equal-length period immediately
  // before `startDate` — e.g. selecting Jan 16-30 compares against
  // Jan 1-15, not the whole of December. Powers the "vs X last period"
  // caption on the Dashboard's Overall ROAS KPI card; there's no
  // per-brand breakdown of this since that card is a Total-only figure.
  // null when that period had no ads expense at all — same "no campaign"
  // vs "campaign, zero return" distinction as DashboardBrandRowDto.adsRoas.
  previousPeriodRoas: number | null;
  // Present only when the request carried a compareMode — same row shape
  // as the primary range, built from whatever range that mode resolves
  // to, so the frontend can diff every field per brand and Total the same
  // way it diffs the primary range.
  compare?: DashboardCompareDto;
}

@Injectable()
export class DashboardOverviewService {
  constructor(private readonly prisma: PrismaService) {}

  async getOverview(
    startDateParam?: string,
    endDateParam?: string,
    compareMode?: DashboardCompareMode,
    compareStartDateParam?: string,
    compareEndDateParam?: string,
  ): Promise<DashboardOverviewDto> {
    const endDate = endDateParam ?? new Date().toISOString().slice(0, 10);
    const startDate = startDateParam ?? toFirstOfMonthIso(endDate);
    if (startDate > endDate) {
      throw new BadRequestException('startDate must not be after endDate');
    }

    const brands = await this.prisma.brand.findMany({
      where: { isArchived: false },
      orderBy: { code: 'asc' },
      select: { id: true, code: true },
    });
    const brandIds = brands.map((b) => b.id);

    const [current, previousAds] = await Promise.all([
      this.computeRangeRows(startDate, endDate, brands),
      this.previousPeriodAdsTotals(brandIds, startDate, endDate),
    ]);

    let compare: DashboardCompareDto | undefined;
    if (compareMode) {
      const [compareStart, compareEnd] = resolveCompareRange(
        startDate,
        endDate,
        compareMode,
        compareStartDateParam,
        compareEndDateParam,
      );
      const compareRows = await this.computeRangeRows(
        compareStart,
        compareEnd,
        brands,
      );
      compare = {
        startDate: compareStart,
        endDate: compareEnd,
        ...compareRows,
      };
    }

    return {
      startDate,
      endDate,
      brands: current.brands,
      total: current.total,
      previousPeriodRoas:
        previousAds.expense > 0 ? previousAds.gmv / previousAds.expense : null,
      compare,
    };
  }

  // Every field of DashboardBrandRowDto, per brand plus the Total row, for
  // one arbitrary [startDate, endDate] range — shared between the primary
  // range and whatever range `compare` resolves to, so both are built by
  // the exact same aggregation instead of two copies drifting apart.
  private async computeRangeRows(
    startDate: string,
    endDate: string,
    brands: { id: number; code: string }[],
  ): Promise<{ brands: DashboardBrandRowDto[]; total: DashboardBrandRowDto }> {
    const brandIds = brands.map((b) => b.id);
    const overlappedMonths = monthsOverlapped(startDate, endDate);

    const [salesEntries, liveSessions, kolEntries, targets] = await Promise.all(
      [
        this.prisma.dailySalesEntry.findMany({
          where: {
            brandId: { in: brandIds },
            isDeleted: false,
            entryDate: { gte: new Date(startDate), lte: new Date(endDate) },
          },
          select: {
            brandId: true,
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
            entryDate: { gte: new Date(startDate), lte: new Date(endDate) },
          },
          select: { brandId: true, startedAt: true, endedAt: true },
        }),
        this.prisma.kolPerformanceEntry.findMany({
          where: {
            periodMonth: { in: overlappedMonths },
            isDeleted: false,
            campaign: { brandId: { in: brandIds } },
          },
          select: { campaign: { select: { brandId: true, creatorId: true } } },
        }),
        this.prisma.monthlyTarget.findMany({
          where: {
            brandId: { in: brandIds },
            periodMonth: { in: overlappedMonths },
            isDeleted: false,
          },
          select: {
            brandId: true,
            revenueTarget: true,
            kolCountTarget: true,
            mktBudgetPlanned: true,
          },
        }),
      ],
    );

    const targetsByBrand = new Map<
      number,
      {
        revenueTarget: number | null;
        kolCountTarget: number | null;
        mktBudgetPlanned: number | null;
      }
    >();
    for (const t of targets) {
      const acc = targetsByBrand.get(t.brandId) ?? {
        revenueTarget: null,
        kolCountTarget: null,
        mktBudgetPlanned: null,
      };
      acc.revenueTarget = addNullable(
        acc.revenueTarget,
        numOrNull(t.revenueTarget),
      );
      acc.kolCountTarget = addNullable(acc.kolCountTarget, t.kolCountTarget);
      acc.mktBudgetPlanned = addNullable(
        acc.mktBudgetPlanned,
        numOrNull(t.mktBudgetPlanned),
      );
      targetsByBrand.set(t.brandId, acc);
    }

    const kolActualByBrand = new Map<number, Set<number>>();
    for (const e of kolEntries) {
      const { brandId, creatorId } = e.campaign;
      if (creatorId === null) continue;
      if (!kolActualByBrand.has(brandId))
        kolActualByBrand.set(brandId, new Set());
      kolActualByBrand.get(brandId)!.add(creatorId);
    }

    const hoursByBrand = new Map<number, number>();
    for (const s of liveSessions) {
      if (!s.startedAt || !s.endedAt) continue;
      const hours = (s.endedAt.getTime() - s.startedAt.getTime()) / 3_600_000;
      hoursByBrand.set(s.brandId, (hoursByBrand.get(s.brandId) ?? 0) + hours);
    }

    const rows = brands.map((b) =>
      this.buildBrandRow(
        b,
        salesEntries,
        targetsByBrand.get(b.id),
        kolActualByBrand.get(b.id)?.size ?? 0,
        hoursByBrand.get(b.id) ?? 0,
      ),
    );

    return { brands: rows, total: sumRows(rows) };
  }

  private async previousPeriodAdsTotals(
    brandIds: number[],
    startDate: string,
    endDate: string,
  ): Promise<{ gmv: number; expense: number }> {
    const rangeLengthDays = daysBetween(startDate, endDate) + 1;
    const previousEnd = addDays(startDate, -1);
    const previousStart = addDays(previousEnd, -(rangeLengthDays - 1));

    const entries = await this.prisma.dailySalesEntry.findMany({
      where: {
        brandId: { in: brandIds },
        isDeleted: false,
        category: 'ads',
        entryDate: { gte: new Date(previousStart), lte: new Date(previousEnd) },
      },
      select: { adChannel: true, revenue: true, expense: true },
    });

    let gmv = 0;
    let expense = 0;
    for (const e of entries) {
      if (e.adChannel && ROLLUP_AD_CHANNELS.has(e.adChannel)) continue;
      gmv += e.revenue ? Number(e.revenue) : 0;
      expense += e.expense ? Number(e.expense) : 0;
    }
    return { gmv, expense };
  }

  private buildBrandRow(
    brand: { id: number; code: string },
    allEntries: {
      brandId: number;
      platform: string;
      category: string;
      adChannel: string | null;
      revenue: unknown;
      expense: unknown;
    }[],
    target:
      | {
          revenueTarget: number | null;
          kolCountTarget: number | null;
          mktBudgetPlanned: number | null;
        }
      | undefined,
    kolActual: number,
    officialLiveHours: number,
  ): DashboardBrandRowDto {
    const entries = allEntries.filter((e) => e.brandId === brand.id);

    let revOnlineActual = 0;
    let revOfflineActual = 0;
    let adsGmv = 0;
    let adsExpense = 0;
    let affiliateLiveRev = 0;
    let officialLiveRev = 0;

    for (const e of entries) {
      const revenue = e.revenue ? Number(e.revenue) : 0;
      const expense = e.expense ? Number(e.expense) : 0;

      if (e.category === 'ads') {
        if (e.adChannel && ROLLUP_AD_CHANNELS.has(e.adChannel)) continue;
        adsGmv += revenue;
        adsExpense += expense;
        continue;
      }

      if (e.platform === 'offline') revOfflineActual += revenue;
      else revOnlineActual += revenue;

      if (e.category === 'affiliate_live') affiliateLiveRev += revenue;
      if (e.category === 'official_live') officialLiveRev += revenue;
    }

    const budgetPlanned = target?.mktBudgetPlanned ?? null;

    return {
      brand: brand.code,
      revOnlineActual,
      revOnlineTarget: target?.revenueTarget ?? null,
      revOfflineActual,
      adsGmv,
      adsExpense,
      adsRoas: adsExpense > 0 ? adsGmv / adsExpense : null,
      affiliateLiveRev,
      officialLiveRev,
      officialLiveHours,
      kolActual,
      kolTarget: target?.kolCountTarget ?? null,
      budgetUsedAmount: adsExpense,
      budgetPlanned,
      budgetUsedPct:
        budgetPlanned && budgetPlanned > 0
          ? (adsExpense / budgetPlanned) * 100
          : null,
    };
  }
}

function numOrNull(v: unknown): number | null {
  return v !== undefined && v !== null ? Number(v) : null;
}

function addNullable(a: number | null, b: number | null): number | null {
  if (b === null) return a;
  return (a ?? 0) + b;
}

// Resolves compareMode + the primary [startDate, endDate] into the
// compare range's own [startDate, endDate]. 'custom' trusts the caller's
// explicit dates (validated — controller-level DTO checks they're
// well-formed ISO strings, this just checks they were supplied and
// ordered); the other two modes are derived, same as the Google
// Ads/Analytics "Compare" picker this mirrors.
function resolveCompareRange(
  startDate: string,
  endDate: string,
  mode: DashboardCompareMode,
  compareStartDateParam?: string,
  compareEndDateParam?: string,
): [string, string] {
  if (mode === 'custom') {
    if (!compareStartDateParam || !compareEndDateParam) {
      throw new BadRequestException(
        'compareStartDate and compareEndDate are required when compareMode is custom',
      );
    }
    if (compareStartDateParam > compareEndDateParam) {
      throw new BadRequestException(
        'compareStartDate must not be after compareEndDate',
      );
    }
    return [compareStartDateParam, compareEndDateParam];
  }

  if (mode === 'previous_year') {
    return [shiftYears(startDate, -1), shiftYears(endDate, -1)];
  }

  // previous_period: the equal-length range immediately before startDate
  // — e.g. selecting Jan 16-30 compares against Jan 1-15, not the whole
  // of December. Same math previousPeriodAdsTotals already used.
  const rangeLengthDays = daysBetween(startDate, endDate) + 1;
  const previousEnd = addDays(startDate, -1);
  const previousStart = addDays(previousEnd, -(rangeLengthDays - 1));
  return [previousStart, previousEnd];
}

// setUTCFullYear alone mishandles Feb 29: shifting it to a non-leap year
// rolls over to Mar 1 instead of clamping to Feb 28 (confirmed —
// new Date('2028-02-29').setUTCFullYear(2027) gives 2027-03-01). Compute
// the target month's actual day count and clamp to it instead.
function shiftYears(dateStr: string, years: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  const targetYear = d.getUTCFullYear() + years;
  const month = d.getUTCMonth();
  const day = d.getUTCDate();
  const daysInTargetMonth = new Date(
    Date.UTC(targetYear, month + 1, 0),
  ).getUTCDate();
  return new Date(Date.UTC(targetYear, month, Math.min(day, daysInTargetMonth)))
    .toISOString()
    .slice(0, 10);
}

function daysBetween(startDate: string, endDate: string): number {
  const start = new Date(`${startDate}T00:00:00Z`).getTime();
  const end = new Date(`${endDate}T00:00:00Z`).getTime();
  return Math.round((end - start) / 86_400_000);
}

// First-of-month Date for every calendar month [startDate, endDate]
// touches, ascending — matches monthly_targets/kol_performance_entries'
// own periodMonth storage (always the 1st of the month, UTC midnight).
function monthsOverlapped(startDate: string, endDate: string): Date[] {
  const months: Date[] = [];
  let cursor = new Date(`${toFirstOfMonthIso(startDate)}T00:00:00Z`);
  const last = new Date(`${toFirstOfMonthIso(endDate)}T00:00:00Z`);
  while (cursor <= last) {
    months.push(new Date(cursor));
    cursor = new Date(
      Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1),
    );
  }
  return months;
}

// Total row — sums every actual figure across brands; a target/budget
// field only sums the brands that actually have one set (nulls don't
// contribute 0), and the percentage/ROAS is recomputed from the summed
// actual/planned rather than averaging each brand's own figure.
function sumRows(rows: DashboardBrandRowDto[]): DashboardBrandRowDto {
  const sum = (f: (r: DashboardBrandRowDto) => number) => sumBy(rows, f);
  const sumNullable = (f: (r: DashboardBrandRowDto) => number | null) =>
    sumByNullable(rows, f);

  const adsGmv = sum((r) => r.adsGmv);
  const adsExpense = sum((r) => r.adsExpense);
  const budgetUsedAmount = sum((r) => r.budgetUsedAmount);
  const budgetPlanned = sumNullable((r) => r.budgetPlanned);

  return {
    brand: 'Total',
    revOnlineActual: sum((r) => r.revOnlineActual),
    revOnlineTarget: sumNullable((r) => r.revOnlineTarget),
    revOfflineActual: sum((r) => r.revOfflineActual),
    adsGmv,
    adsExpense,
    adsRoas: adsExpense > 0 ? adsGmv / adsExpense : null,
    affiliateLiveRev: sum((r) => r.affiliateLiveRev),
    officialLiveRev: sum((r) => r.officialLiveRev),
    officialLiveHours: sum((r) => r.officialLiveHours),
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
