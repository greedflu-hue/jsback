import { IsIn, IsInt, IsOptional, IsString, Min } from 'class-validator';
import { Type } from 'class-transformer';

export class GetTopKolsDto {
  @IsString()
  brand!: string;

  @IsIn(['paid', 'barter'])
  entryType!: 'paid' | 'barter';

  // Calendar year to rank within — defaults to the current year. Matches
  // the frontend's own "Monthly, Jan - Dec" framing (one full year per
  // view, not a rolling 12 months).
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  year?: number;
}
