import { Controller, Get, Query } from '@nestjs/common';
import { GetMonthlyReportDto } from './dto/get-monthly-report.dto.js';
import {
  MonthlyReportService,
  type MonthlyReportRowDto,
} from './monthly-report.service.js';

@Controller('monthly-report')
export class MonthlyReportController {
  constructor(private readonly monthlyReport: MonthlyReportService) {}

  @Get()
  get(
    @Query() query: GetMonthlyReportDto,
  ): Promise<{
    brand: string;
    months: MonthlyReportRowDto[];
    previousYearMonths: MonthlyReportRowDto[];
  }> {
    return this.monthlyReport.getReport(query.brand, query.endMonth);
  }
}
