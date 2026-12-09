// Maps to `creators` (schema.dbml). Populated entirely by the Excel
// importer — no Add-KOL-via-search flow anymore (that went through
// jsw-kol-backend's common/kol-client/, deleted when this repo stopped
// depending on jsw-kol-backend). List/View only for now, same scope cut
// as kol-performance/kol-product-shipments.
import { Module } from '@nestjs/common';
import { CreatorsController } from './creators.controller.js';
import { CreatorsService } from './creators.service.js';

@Module({
  controllers: [CreatorsController],
  providers: [CreatorsService],
})
export class CreatorsModule {}
