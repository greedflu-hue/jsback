import { Controller, Get, Query } from '@nestjs/common';
import { KolPerformanceService, type KolPerformanceEntryDto } from './kol-performance.service.js';
import { ListKolPerformanceDto } from './dto/list-kol-performance.dto.js';

@Controller('kol-performance')
export class KolPerformanceController {
  constructor(private readonly kolPerformance: KolPerformanceService) {}

  @Get()
  list(@Query() query: ListKolPerformanceDto): Promise<KolPerformanceEntryDto[]> {
    return this.kolPerformance.list({
      brandCode: query.brand,
      entryType: query.entryType,
      accountName: query.accountName,
      startDate: query.startDate,
      endDate: query.endDate,
    });
  }
}
