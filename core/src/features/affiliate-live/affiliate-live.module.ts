// Maps to `affiliate_live_sessions` (schema.dbml). Structurally near-
// identical to official-live, plus `creator_id` and `is_paid`. PIC
// ownership is still an open question — see blocker table in
// System_Design_Reference.md.
//
// Scope cut 2026-09-07: List/View only for now, same as official-live.
import { Module } from '@nestjs/common';
import { AffiliateLiveController } from './affiliate-live.controller.js';
import { AffiliateLiveService } from './affiliate-live.service.js';

@Module({
  controllers: [AffiliateLiveController],
  providers: [AffiliateLiveService],
})
export class AffiliateLiveModule {}
