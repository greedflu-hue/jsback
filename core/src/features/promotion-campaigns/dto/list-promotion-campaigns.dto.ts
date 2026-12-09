import { IsDateString, IsOptional, IsString } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';

export class ListPromotionCampaignsDto extends PaginationQueryDto {
  @IsOptional()
  @IsString()
  brand?: string;

  // Single-day point query — for a future "Promotion of the Day" daily
  // reminder view (not built yet). Mutually exclusive in practice with
  // startDate/endDate below; if both are somehow sent, `date` wins (see
  // service).
  @IsOptional()
  @IsDateString()
  date?: string;

  // Range-overlap query, for the Promotion Campaigns management page's
  // month-browse (2026-09-11) — a campaign showing up here needs to
  // overlap [startDate, endDate] at all, not fall on one exact day.
  // Neither this nor `date` given at all means no date filter — every
  // non-deleted campaign, for "browse everything."
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @IsDateString()
  endDate?: string;
}
