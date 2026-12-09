import { IsDateString, IsOptional } from 'class-validator';

export class GetTodayFocusDetailDto {
  // Chart range — defaults to the 1st of the current month through today.
  // Independent of `date` below: Today's Event / Promotion of the Day
  // always reflect the actual current day, not wherever the chart range
  // happens to end.
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @IsDateString()
  endDate?: string;

  // Defaults to today. Only affects Today's Event / Promotion of the Day.
  @IsOptional()
  @IsDateString()
  date?: string;
}
