// Maps to `official_live_sessions` (schema.dbml). 2-phase: reserve
// (status=scheduled) then fill results (status=completed). Feeds the
// live-reminder worker (see ../worker/live-reminder.worker.ts).
//
// Scope cut 2026-09-07: List/View only for now — no Add/Fill Results/
// Cancel/Delete/Duplicate endpoints. See jsw-sales-ops/docs/BACKEND_PLAN.md "วันที่ 4-5".
import { Module } from '@nestjs/common';
import { OfficialLiveController } from './official-live.controller.js';
import { OfficialLiveService } from './official-live.service.js';

@Module({
  controllers: [OfficialLiveController],
  providers: [OfficialLiveService],
})
export class OfficialLiveModule {}
