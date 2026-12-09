import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { CreatorDetailDto } from './dto/creator-detail.dto.js';
import { KalodataService } from './kalodata.service.js';

@Controller('kalodata/creators')
export class KalodataController {
  constructor(private readonly kalodata: KalodataService) {}

  @Post('detail')
  @HttpCode(HttpStatus.OK)
  getCreatorDetail(
    @Body() body: CreatorDetailDto,
  ): Promise<Record<string, unknown>> {
    return this.kalodata.getCreatorDetail(body);
  }
}
