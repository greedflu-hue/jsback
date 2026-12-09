import { Controller, Get, Query } from '@nestjs/common';
import type { PaginatedResult } from '../../common/dto/paginated-result.dto.js';
import { DailySalesService, type DailySalesBreakdownDto, type DailySalesGroup } from './daily-sales.service.js';
import { GetDailySalesBreakdownDto } from './dto/get-daily-sales-breakdown.dto.js';
import { ListDailySalesDto } from './dto/list-daily-sales.dto.js';

@Controller('daily-sales')
export class DailySalesController {
  constructor(private readonly dailySales: DailySalesService) {}

  // One row per (brand, date) — already aggregated across platform/
  // category/ad_channel, since the Daily Sales page shows a rollup, not
  // the raw long-format rows. `brand` filters by Brand.code (e.g. "RDL");
  // startDate/endDate are ISO dates (YYYY-MM-DD), both optional.
  @Get()
  list(@Query() query: ListDailySalesDto): Promise<PaginatedResult<DailySalesGroup>> {
    return this.dailySales.listGroupedByBrandAndDate({
      page: query.page,
      limit: query.limit,
      brandCode: query.brand,
      startDate: query.startDate,
      endDate: query.endDate,
    });
  }

  // Ungrouped detail for one (brand, date), split by platform/category/
  // ad_channel — powers the View Entry modal's breakdown sections, which
  // the list endpoint's aggregate gmv/adsGmv/adsExpense can't fill.
  @Get('breakdown')
  getBreakdown(@Query() query: GetDailySalesBreakdownDto): Promise<DailySalesBreakdownDto> {
    return this.dailySales.getBreakdown({ brandCode: query.brand, date: query.date });
  }
}
