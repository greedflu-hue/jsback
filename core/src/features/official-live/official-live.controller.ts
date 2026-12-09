import { Controller, Get, Query } from '@nestjs/common';
import { OfficialLiveService, type OfficialLiveSessionDto } from './official-live.service.js';
import { ListOfficialLiveDto } from './dto/list-official-live.dto.js';

@Controller('official-live')
export class OfficialLiveController {
  constructor(private readonly officialLive: OfficialLiveService) {}

  @Get()
  list(@Query() query: ListOfficialLiveDto): Promise<OfficialLiveSessionDto[]> {
    return this.officialLive.list({
      brandCode: query.brand,
      platform: query.platform,
      startDate: query.startDate,
      endDate: query.endDate,
    });
  }
}
