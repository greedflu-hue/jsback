// Maps to `promotion_campaigns` (schema.dbml, absorbed old
// daily_promotions). Unlike official-live/affiliate-live/content-graphic/
// kol-performance, this one can't be List-only: there is no
// promotion parser in features/importer/, so Create is the only way data gets
// in. See jsw-sales-ops/docs/BACKEND_PLAN.md "วันที่ 8" for the field/scope cuts
// (financial fields + `status` still open questions with the team).
import { Module } from '@nestjs/common';
import { PromotionCampaignsController } from './promotion-campaigns.controller.js';
import { PromotionCampaignsService } from './promotion-campaigns.service.js';

@Module({
  controllers: [PromotionCampaignsController],
  providers: [PromotionCampaignsService],
})
export class PromotionCampaignsModule {}
