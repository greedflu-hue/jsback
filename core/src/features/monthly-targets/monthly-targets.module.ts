// Maps to `monthly_targets` (schema.dbml). No monthly-targets parser
// in features/importer/ — same as promotion_campaigns, Create is the only way
// data gets in, so this can't be List-only. Was blocked entirely on one
// open question (mktBudgetPlanned: KOL-only or combined across every
// channel?) until it was confirmed combined on 2026-10-01 — see
// sales.schema.prisma's model comment.
import { Module } from '@nestjs/common';
import { MonthlyTargetsController } from './monthly-targets.controller.js';
import { MonthlyTargetsService } from './monthly-targets.service.js';

@Module({
  controllers: [MonthlyTargetsController],
  providers: [MonthlyTargetsService],
})
export class MonthlyTargetsModule {}
