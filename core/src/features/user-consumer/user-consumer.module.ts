import { Module } from '@nestjs/common';
import { UserConsumerController } from './user-consumer.controller.js';
import { UserConsumerService } from './user-consumer.service.js';

@Module({
  controllers: [UserConsumerController],
  providers: [UserConsumerService],
})
export class UserConsumerModule {}
