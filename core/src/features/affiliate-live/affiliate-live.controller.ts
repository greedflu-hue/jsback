import { Controller, Get, Query } from '@nestjs/common';
import { AffiliateLiveService, type AffiliateLiveSessionDto } from './affiliate-live.service.js';
import { ListAffiliateLiveDto } from './dto/list-affiliate-live.dto.js';

@Controller('affiliate-live')
export class AffiliateLiveController {
  constructor(private readonly affiliateLive: AffiliateLiveService) {}

  @Get()
  list(@Query() query: ListAffiliateLiveDto): Promise<AffiliateLiveSessionDto[]> {
    return this.affiliateLive.list({
      brandCode: query.brand,
      platform: query.platform,
      startDate: query.startDate,
      endDate: query.endDate,
    });
  }
}
