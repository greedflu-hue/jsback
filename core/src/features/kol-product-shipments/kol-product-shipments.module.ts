// Maps to `kol_product_shipments` (schema.dbml). Address lives per-shipment,
// not on `creators` — a creator can ship to a different address each round.
// SKU/product fields are free text for now, not FK'd to any product catalog.
//
// List/View only, same scope cut as kol-performance — every field here is
// already covered by the kol_performance Excel import.
import { Module } from '@nestjs/common';
import { KolProductShipmentsController } from './kol-product-shipments.controller.js';
import { KolProductShipmentsService } from './kol-product-shipments.service.js';

@Module({
  controllers: [KolProductShipmentsController],
  providers: [KolProductShipmentsService],
})
export class KolProductShipmentsModule {}
