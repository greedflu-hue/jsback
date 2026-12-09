import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { AuthenticatedRequest } from '../../common/auth/jwt-verify.guard.js';
import { CurrentUserService } from '../../common/auth/current-user.service.js';
import {
  PromotionCampaignsService,
  type PromotionCampaignDto,
} from './promotion-campaigns.service.js';
import { CreatePromotionCampaignDto } from './dto/create-promotion-campaign.dto.js';
import { UpdatePromotionCampaignDto } from './dto/update-promotion-campaign.dto.js';
import type { PaginatedResult } from '../../common/dto/paginated-result.dto.js';
import { ListPromotionCampaignsDto } from './dto/list-promotion-campaigns.dto.js';

@Controller('promotion-campaigns')
export class PromotionCampaignsController {
  constructor(
    private readonly promotionCampaigns: PromotionCampaignsService,
    private readonly currentUser: CurrentUserService,
  ) {}

  // `date` backs a future "Promotion of the Day" daily view;
  // `startDate`/`endDate` back the Promotion Campaigns page's month-
  // browse; neither given returns every non-deleted campaign. See
  // service.list()'s comment.
  @Get()
  list(
    @Query() query: ListPromotionCampaignsDto,
  ): Promise<PaginatedResult<PromotionCampaignDto>> {
    return this.promotionCampaigns.list({
      page: query.page,
      limit: query.limit,
      brandCode: query.brand,
      date: query.date,
      startDate: query.startDate,
      endDate: query.endDate,
    });
  }

  @Get(':id')
  findOne(@Param('id') id: string): Promise<PromotionCampaignDto> {
    return this.promotionCampaigns.findOne(id);
  }

  @Post()
  async create(
    @Body() body: CreatePromotionCampaignDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<PromotionCampaignDto> {
    const userId = await this.currentUser.resolveId(request);
    return this.promotionCampaigns.create(body, userId);
  }

  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body() body: UpdatePromotionCampaignDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<PromotionCampaignDto> {
    const userId = await this.currentUser.resolveId(request);
    return this.promotionCampaigns.update(id, body, userId);
  }

  // Soft delete (stopgap until `status` ships) — see service comment.
  @Delete(':id')
  @HttpCode(204)
  async remove(
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    const userId = await this.currentUser.resolveId(request);
    return this.promotionCampaigns.remove(id, userId);
  }
}
