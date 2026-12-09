import { Module } from '@nestjs/common';
import { TodayFocusController } from './today-focus.controller.js';
import { TodayFocusService } from './today-focus.service.js';

@Module({
  controllers: [TodayFocusController],
  providers: [TodayFocusService],
})
export class TodayFocusModule {}
