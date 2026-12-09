import { IsDateString, IsNumber, IsOptional, IsString } from 'class-validator';

export class UpdateMonthlyTargetDto {
  @IsOptional()
  @IsString()
  brand?: string;

  @IsOptional()
  @IsDateString()
  periodMonth?: string;

  @IsOptional()
  @IsNumber()
  revenueTarget?: number;

  @IsOptional()
  @IsNumber()
  kolCountTarget?: number;

  @IsOptional()
  @IsNumber()
  mktBudgetPlanned?: number;
}
