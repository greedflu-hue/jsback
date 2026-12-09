import { IsDateString, IsOptional } from 'class-validator';

export class GetTodayFocusDto {
  // Defaults to today (server time) when omitted.
  @IsOptional()
  @IsDateString()
  date?: string;
}
