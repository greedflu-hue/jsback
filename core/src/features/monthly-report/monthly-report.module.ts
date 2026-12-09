// One brand's 12-month breakdown (by platform), for the Monthly Report
// page's main table + GMV trend chart (the trend is just this table's
// overallSales column — no separate endpoint for it). Two columns the
// frontend's mock data has — officialRoi and paidRoi — always come back
// null: neither ROI formula is confirmed with Marketing yet. Demographics
// (audience_insights) were cut from scope, see docs/PLAN.md.
import { Module } from '@nestjs/common';
import { MonthlyReportController } from './monthly-report.controller.js';
import { MonthlyReportService } from './monthly-report.service.js';

@Module({
  controllers: [MonthlyReportController],
  providers: [MonthlyReportService],
})
export class MonthlyReportModule {}
