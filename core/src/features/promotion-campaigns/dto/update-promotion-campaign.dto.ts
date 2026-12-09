import {
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
} from 'class-validator';
import { PROMOTION_PLATFORMS } from './create-promotion-campaign.dto.js';

export class UpdatePromotionCampaignDto {
  @IsOptional()
  @IsString()
  brand?: string;

  @IsOptional()
  @IsString()
  campaignName?: string;

  @IsOptional()
  @IsIn(PROMOTION_PLATFORMS)
  platform?: (typeof PROMOTION_PLATFORMS)[number];

  @IsOptional()
  @IsDateString()
  promoDate?: string;

  @IsOptional()
  @IsDateString()
  promoDateEnd?: string;

  @IsOptional()
  @IsString()
  timeSlot?: string;

  @IsOptional()
  @IsString()
  discountDetail?: string;

  // Same provisional status as on create — see that DTO's comment.
  @IsOptional()
  @IsNumber()
  minSpend?: number;

  @IsOptional()
  @IsNumber()
  maxCap?: number;

  @IsOptional()
  @IsString()
  promoType?: string;

  @IsOptional()
  @IsInt()
  qty?: number;

  @IsOptional()
  @IsString()
  details?: string;

  // Results, entered once the promo has actually run — update-only (not
  // on CreatePromotionCampaignDto), since there's nothing real to report
  // yet at creation time.
  @IsOptional()
  @IsNumber()
  totalGmv?: number;

  @IsOptional()
  @IsNumber()
  totalUsed?: number;

  @IsOptional()
  @IsNumber()
  totalDiscountAmt?: number;

  @IsOptional()
  @IsInt()
  totalOrders?: number;

  @IsOptional()
  @IsString()
  remarks?: string;
}
