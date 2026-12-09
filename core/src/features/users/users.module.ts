import { Module } from '@nestjs/common';
import { AuthAdminClient } from '../../common/auth/auth-admin.client.js';
import { UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';

@Module({
  controllers: [UsersController],
  providers: [UsersService, AuthAdminClient],
})
export class UsersModule {}
