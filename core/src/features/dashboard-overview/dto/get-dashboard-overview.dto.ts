import { IsDateString, IsIn, IsOptional } from 'class-validator';

export type DashboardCompareMode =
  'previous_period' | 'previous_year' | 'custom';

export class GetDashboardOverviewDto {
  // Both default to the 1st of the current month through today — the
  // same MTD window Today's Focus uses — when omitted.
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @IsDateString()
  endDate?: string;

  // Omitted entirely means no `compare` block in the response — the
  // Dashboard only requests this once the user turns Compare on.
  @IsOptional()
  @IsIn(['previous_period', 'previous_year', 'custom'])
  compareMode?: DashboardCompareMode;

  // Required only when compareMode is 'custom' — ignored otherwise, since
  // the other two modes derive their range from startDate/endDate.
  @IsOptional()
  @IsDateString()
  compareStartDate?: string;

  @IsOptional()
  @IsDateString()
  compareEndDate?: string;
}
