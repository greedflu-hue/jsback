import { Module } from '@nestjs/common';
import { ImporterController } from './importer.controller.js';
import { ImporterService } from './importer.service.js';
import { CreatorsUpsertService } from './creators-upsert.service.js';
import { DailySalesUpsertService } from './daily-sales-upsert.service.js';
import { LiveSessionsUpsertService } from './live-sessions-upsert.service.js';
import { ContentPostsUpsertService } from './content-posts-upsert.service.js';
import { KolPerformanceUpsertService } from './kol-performance-upsert.service.js';

@Module({
  controllers: [ImporterController],
  providers: [
    ImporterService,
    CreatorsUpsertService,
    DailySalesUpsertService,
    LiveSessionsUpsertService,
    ContentPostsUpsertService,
    KolPerformanceUpsertService,
  ],
})
export class ImporterModule {}
