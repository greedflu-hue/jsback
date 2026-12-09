import { Controller, Get, Query } from '@nestjs/common';
import type { PaginatedResult } from '../../common/dto/paginated-result.dto.js';
import { ContentGraphicService, type ContentGraphicDto } from './content-graphic.service.js';
import { ListContentGraphicDto } from './dto/list-content-graphic.dto.js';

@Controller('content-graphic')
export class ContentGraphicController {
  constructor(private readonly contentGraphic: ContentGraphicService) {}

  @Get()
  list(@Query() query: ListContentGraphicDto): Promise<PaginatedResult<ContentGraphicDto>> {
    return this.contentGraphic.list({
      page: query.page,
      limit: query.limit,
      brandCode: query.brand,
      platform: query.platform,
      startDate: query.startDate,
      endDate: query.endDate,
    });
  }
}
