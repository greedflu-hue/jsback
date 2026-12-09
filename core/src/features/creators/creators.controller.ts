import { Controller, Get, Query } from '@nestjs/common';
import type { PaginatedResult } from '../../common/dto/paginated-result.dto.js';
import { CreatorsService, type CreatorDto } from './creators.service.js';
import { ListCreatorsDto } from './dto/list-creators.dto.js';

@Controller('creators')
export class CreatorsController {
  constructor(private readonly creators: CreatorsService) {}

  @Get()
  list(@Query() query: ListCreatorsDto): Promise<PaginatedResult<CreatorDto>> {
    return this.creators.list({
      page: query.page,
      limit: query.limit,
      platform: query.platform,
      accountName: query.accountName,
      isActive: query.isActive,
    });
  }
}
