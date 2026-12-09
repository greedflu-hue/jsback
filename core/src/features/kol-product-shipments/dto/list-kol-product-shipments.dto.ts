import { IsDateString, IsIn, IsOptional, IsString } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';

export class ListKolProductShipmentsDto extends PaginationQueryDto {
  @IsOptional()
  @IsString()
  brand?: string;

  @IsOptional()
  @IsIn(['booked', 'shipped'])
  shipStatus?: string;

  @IsOptional()
  @IsString()
  accountName?: string;

  @IsOptional()
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @IsDateString()
  endDate?: string;
}
