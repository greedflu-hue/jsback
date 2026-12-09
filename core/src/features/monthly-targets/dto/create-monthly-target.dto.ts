import {
  IsDateString,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
} from 'class-validator';

export class CreateMonthlyTargetDto {
  @IsString()
  @IsNotEmpty()
  brand!: string;

  // Any day in the target month works — the service normalizes to the
  // first of the month before writing, matching periodMonth's @db.Date
  // column (one row per brand per calendar month, see the unique index).
  @IsDateString()
  periodMonth!: string;

  @IsNumber()
  revenueTarget!: number;

  @IsOptional()
  @IsNumber()
  kolCountTarget?: number;

  // One combined figure across every channel, not KOL-only — confirmed
  // 2026-10-01 (see the model's own comment in sales.schema.prisma).
  @IsOptional()
  @IsNumber()
  mktBudgetPlanned?: number;
}
