import { Controller, Get, Query } from '@nestjs/common';
import type { PaginatedResult } from '../../common/dto/paginated-result.dto.js';
import {
  KolProductShipmentsService,
  type KolProductShipmentDto,
} from './kol-product-shipments.service.js';
import { ListKolProductShipmentsDto } from './dto/list-kol-product-shipments.dto.js';

@Controller('kol-product-shipments')
export class KolProductShipmentsController {
  constructor(private readonly shipments: KolProductShipmentsService) {}

  @Get()
  list(@Query() query: ListKolProductShipmentsDto): Promise<PaginatedResult<KolProductShipmentDto>> {
    return this.shipments.list({
      page: query.page,
      limit: query.limit,
      brandCode: query.brand,
      shipStatus: query.shipStatus,
      accountName: query.accountName,
      startDate: query.startDate,
      endDate: query.endDate,
    });
  }
}
