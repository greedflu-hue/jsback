// Maps to `content_posts` (schema.dbml). Results captured in 2 rounds
// (immediate + 30-day, gated on post_date). Engagement is COALESCE-summed
// live, not stored.
//
// Scope cut 2026-09-07: List/View only for now — `resultsUnlockAt` in the
// DTO is the only "30-day unlock" logic in scope (a computed flag, not a
// manual-entry endpoint). See jsw-sales-ops/docs/BACKEND_PLAN.md "วันที่ 6".
//
// Route/feature named "content-graphic" to match the frontend's naming
// (jsw-dashboard-frontend's Content Graphic page) — the underlying Prisma
// model/table stay `ContentPost`/`content_posts`, unrelated to this rename.
import { Module } from '@nestjs/common';
import { ContentGraphicController } from './content-graphic.controller.js';
import { ContentGraphicService } from './content-graphic.service.js';

@Module({
  controllers: [ContentGraphicController],
  providers: [ContentGraphicService],
})
export class ContentGraphicModule {}
