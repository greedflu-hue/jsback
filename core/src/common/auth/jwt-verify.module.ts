import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtVerifyGuard } from './jwt-verify.guard.js';
import { CurrentUserService } from './current-user.service.js';
import { RolesGuard } from './roles.guard.js';

// Global — every request must carry a Bearer JWT (see main.ts), so the
// guard applies app-wide rather than being repeated on each controller.
// CurrentUserService lives here too — any feature writing entered_by/
// updated_by needs it, so it's app-wide like the guard it depends on.
// RolesGuard is NOT registered as an APP_GUARD — most routes here have no
// role restriction at all, so it's opt-in per controller via
// @UseGuards(RolesGuard) + @Roles(...), exported from here just so it's
// injectable wherever a feature module needs it (same reason JwtVerifyGuard
// itself is exported).
@Global()
@Module({
  providers: [
    JwtVerifyGuard,
    { provide: APP_GUARD, useClass: JwtVerifyGuard },
    CurrentUserService,
    RolesGuard,
  ],
  exports: [JwtVerifyGuard, CurrentUserService, RolesGuard],
})
export class JwtVerifyModule {}
