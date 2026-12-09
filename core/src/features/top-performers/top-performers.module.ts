import { Module } from '@nestjs/common';
import { TopPerformersController } from './top-performers.controller.js';
import { TopPerformersService } from './top-performers.service.js';

@Module({
  controllers: [TopPerformersController],
  providers: [TopPerformersService],
})
export class TopPerformersModule {}
