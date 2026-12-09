import {
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
} from 'class-validator';

// Matches PlatformCode minus the offline/meta/unknown values that don't
// apply to a promotion (those exist for daily_sales_entries' own reasons —
// see brands.schema.prisma). "All" isn't a real platform — the frontend's
// shared PLATFORMS list includes it for its own filter dropdown reuse; a
// create/update that sends it (or omits platform) means no single
// platform, so it's mapped to null rather than accepted as a value here.
export const PROMOTION_PLATFORMS = ['Shopee', 'TikTok', 'Lazada'] as const;

export class CreatePromotionCampaignDto {
  @IsString()
  @IsNotEmpty()
  brand!: string;

  @IsString()
  @IsNotEmpty()
  campaignName!: string;

  @IsOptional()
  @IsIn(PROMOTION_PLATFORMS)
  platform?: (typeof PROMOTION_PLATFORMS)[number];

  @IsDateString()
  promoDate!: string;

  // Unset means a single-day promo — see promotions.schema.prisma's
  // model comment on how list() treats that the same as promoDateEnd
  // equal to promoDate.
  @IsOptional()
  @IsDateString()
  promoDateEnd?: string;

  @IsOptional()
  @IsString()
  timeSlot?: string;

  @IsOptional()
  @IsString()
  discountDetail?: string;

  // Not yet confirmed with Marketing whether every brand uses these the
  // same way (jsw-sales-ops/docs/BACKEND_PLAN.md "วันที่ 8" §7) — accepted and stored
  // ahead of that confirmation per 2026-09-11 direction, but treat the
  // meaning as provisional until it's actually confirmed.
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
}
