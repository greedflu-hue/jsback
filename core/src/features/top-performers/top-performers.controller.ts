import { Controller, Get, Query } from '@nestjs/common';
import { GetTopContentDto } from './dto/get-top-content.dto.js';
import { GetTopKolsDto } from './dto/get-top-kols.dto.js';
import { TopPerformersService } from './top-performers.service.js';

// Backs the "Creator & Content Reports" page's four Top-3 cards (Paid
// KOLs, Barter, Videos, Posts) — see top-performers.service.ts for why
// KOLs/Barter rank by GMV (a real field on kol_performance_entries, even
// though the frontend table never shows it) while Videos/Posts rank by
// views instead (content_posts has no GMV concept at all).
@Controller('top-performers')
export class TopPerformersController {
  constructor(private readonly topPerformers: TopPerformersService) {}

  @Get('kols')
  getKols(@Query() query: GetTopKolsDto) {
    return this.topPerformers.getTopKols(
      query.brand,
      query.entryType,
      query.year,
    );
  }

  @Get('content')
  getContent(@Query() query: GetTopContentDto) {
    return this.topPerformers.getTopContent(
      query.brand,
      query.contentType,
      query.startDate,
      query.endDate,
    );
  }
}
