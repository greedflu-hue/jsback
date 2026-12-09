import { Module } from '@nestjs/common';
import { DailySalesController } from './daily-sales.controller.js';
import { DailySalesService } from './daily-sales.service.js';

@Module({
  controllers: [DailySalesController],
  providers: [DailySalesService],
})
export class DailySalesModule {}
