import { Controller, Get, Query } from '@nestjs/common';
import { GetDashboardOverviewDto } from './dto/get-dashboard-overview.dto.js';
import {
  DashboardOverviewService,
  type DashboardOverviewDto,
} from './dashboard-overview.service.js';

// Backs the Dashboard page's KPI cards and Sales Channel table — same
// figures as Today's Focus, generalized from a fixed MTD window to
// whatever [startDate, endDate] the Dashboard's own date-range filter
// picks (see dashboard-overview.service.ts for how targets/KOL actuals
// generalize across a range that spans more than one calendar month).
@Controller('dashboard-overview')
export class DashboardOverviewController {
  constructor(private readonly dashboardOverview: DashboardOverviewService) {}

  @Get()
  get(@Query() query: GetDashboardOverviewDto): Promise<DashboardOverviewDto> {
    return this.dashboardOverview.getOverview(
      query.startDate,
      query.endDate,
      query.compareMode,
      query.compareStartDate,
      query.compareEndDate,
    );
  }
}
