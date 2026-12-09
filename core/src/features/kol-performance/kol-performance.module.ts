// Maps to `kol_performance_entries` (schema.dbml). entry_type = paid |
// barter | affiliate_creator. Cost-per-impression/like/comment/save/share
// rates computed live from reach — not stored. Deliberately excluded from
// MTD rollups (see table note) to avoid double-counting daily_sales_entries.
//
// Scope cut 2026-09-07: List/View only for now — the "Add Assignment
// Modal" (barter/affiliate_creator) and paid auto-sync/edit flow described
// in System_Design_Reference.md are kept as design, not built, since Excel
// import already covers every field (upsertKolPerformance also writes the
// linked kol_product_shipments row). See jsw-sales-ops/docs/BACKEND_PLAN.md "วันที่ 7".
import { Module } from '@nestjs/common';
import { KolPerformanceController } from './kol-performance.controller.js';
import { KolPerformanceService } from './kol-performance.service.js';

@Module({
  controllers: [KolPerformanceController],
  providers: [KolPerformanceService],
})
export class KolPerformanceModule {}
