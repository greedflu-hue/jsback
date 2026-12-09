import { Module } from '@nestjs/common';
import { DashboardOverviewController } from './dashboard-overview.controller.js';
import { DashboardOverviewService } from './dashboard-overview.service.js';

@Module({
  controllers: [DashboardOverviewController],
  providers: [DashboardOverviewService],
})
export class DashboardOverviewModule {}
