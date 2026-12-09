import { Type } from 'class-transformer';
import {
  IsArray,
  IsDateString,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';
import { BrandPlatformDto } from './brand-platform.dto.js';

// No `code` field, deliberately — not merely optional. Several
// importer parsers (daily-sales-parser.ts's BRAND_AD_CHANNEL_MAP and
// EQQ_NEEDS_CONFIRM, kol-performance-parser.ts's Laka Focus Affi branch) still key hardcoded per-brand logic off the
// literal code string; renaming it post-creation would silently orphan
// a brand from logic that still checks for the old value. If a code
// genuinely needs to change, that's a manual DB job with those call
// sites reviewed at the same time, not a form field.
export class UpdateBrandDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsDateString()
  launchDate?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  aliases?: string[];

  // Full desired list, not a delta — the service reconciles by
  // replacing whatever's currently stored (see BrandsService.update()).
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BrandPlatformDto)
  platforms?: BrandPlatformDto[];
}
