import { Module } from '@nestjs/common';
import { AuthAdminClient } from '../../common/auth/auth-admin.client.js';
import { MeController } from './me.controller.js';

// No own providers — CurrentUserService is exported globally by
// JwtVerifyModule already (see jwt-verify.module.ts).
@Module({
  controllers: [MeController],
  providers: [AuthAdminClient],
})
export class MeModule {}
