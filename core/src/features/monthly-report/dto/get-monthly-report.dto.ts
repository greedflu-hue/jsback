import { IsOptional, IsString, Matches } from 'class-validator';

export class GetMonthlyReportDto {
  @IsString()
  brand!: string;

  // "YYYY-MM" — the last of the 12 months returned. Defaults to the
  // current month.
  @IsOptional()
  @Matches(/^\d{4}-\d{2}$/)
  endMonth?: string;
}
