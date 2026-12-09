import { Controller, Get, Param, Query } from '@nestjs/common';
import { GetTodayFocusDetailDto } from './dto/get-today-focus-detail.dto.js';
import { GetTodayFocusDto } from './dto/get-today-focus.dto.js';
import {
  TodayFocusService,
  type TodayFocusDetailDto,
  type TodayFocusSnapshotDto,
} from './today-focus.service.js';

// One row per brand plus a Total row, combining daily_sales_entries,
// official_live_sessions, kol_performance_entries, and monthly_targets —
// the first of the real Overview aggregation endpoints (see the Monthly
// Report / Dashboard By-Brand cards for the natural next ones, which
// reuse the same shape at a monthly instead of daily/MTD grain). Two
// fields this app can't compute yet are left out of scope on purpose:
// an ROI figure (formula still unconfirmed with Marketing) and anything
// under "Special Affiliate Creators Performance" (neither the formula
// nor its source fields — Creator's Cost, Ads Cost — exist anywhere).
@Controller('today-focus')
export class TodayFocusController {
  constructor(private readonly todayFocus: TodayFocusService) {}

  @Get()
  get(@Query() query: GetTodayFocusDto): Promise<TodayFocusSnapshotDto> {
    return this.todayFocus.getSnapshot(query.date);
  }

  // Drill-down behind clicking a brand row — daily chart series plus
  // today's live sessions/promotions. See TodayFocusService.getDailyDetail.
  @Get(':brand/detail')
  getDetail(
    @Param('brand') brand: string,
    @Query() query: GetTodayFocusDetailDto,
  ): Promise<TodayFocusDetailDto> {
    return this.todayFocus.getDailyDetail(brand, query);
  }
}
