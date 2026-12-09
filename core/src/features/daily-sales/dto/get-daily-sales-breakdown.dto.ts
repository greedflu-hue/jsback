import { IsDateString, IsString } from 'class-validator';

export class GetDailySalesBreakdownDto {
  @IsString()
  brand!: string;

  @IsDateString()
  date!: string;
}
