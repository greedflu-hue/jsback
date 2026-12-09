import { Module } from '@nestjs/common';
import { KalodataController } from './kalodata.controller.js';
import { KalodataService } from './kalodata.service.js';
import { TrackedCreatorsController } from './tracked-creators.controller.js';
import { TrackedCreatorsService } from './tracked-creators.service.js';
import { TrackedCreatorsSync } from './tracked-creators.sync.js';
import { KalodataSettingsController } from './kalodata-settings.controller.js';
import { KalodataAvatarStore } from './kalodata-avatar.store.js';

@Module({
  controllers: [
    KalodataController,
    TrackedCreatorsController,
    KalodataSettingsController,
  ],
  providers: [
    KalodataService,
    TrackedCreatorsService,
    TrackedCreatorsSync,
    KalodataAvatarStore,
  ],
})
export class KalodataModule {}
