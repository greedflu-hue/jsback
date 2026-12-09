import { IsDateString, IsIn, IsOptional, IsString } from 'class-validator';

export class GetTopContentDto {
  @IsString()
  brand!: string;

  @IsIn(['video', 'post'])
  contentType!: 'video' | 'post';

  // Defaults to the current calendar year — a single post has one
  // postDate, not a 12-month trend (unlike the KOL ranking), so this is
  // just "top 3 within this window," no per-month breakdown.
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @IsDateString()
  endDate?: string;
}
