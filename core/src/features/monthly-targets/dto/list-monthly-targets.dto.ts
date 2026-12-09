import { IsDateString, IsOptional, IsString } from 'class-validator';

export class ListMonthlyTargetsDto {
  @IsOptional()
  @IsString()
  brand?: string;

  // Exact month, not a range — unlike promotion_campaigns' browse view,
  // there's at most one target per brand per month (the unique index), so
  // a single-point filter is all that makes sense here. Omitted means
  // every non-deleted target.
  @IsOptional()
  @IsDateString()
  periodMonth?: string;
}
