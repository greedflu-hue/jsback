// Opt-in guard for routes decorated with @Roles(...) — unlike JwtVerifyGuard
// (global, runs on every request), this only applies where a controller
// explicitly adds @UseGuards(RolesGuard). Most of this app has no role
// restriction at all today; UsersController (admin-only user/role
// management) is the first route that needs one.
import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { CurrentUserService } from './current-user.service.js';
import type { AuthenticatedRequest } from './jwt-verify.guard.js';
import { ROLES_KEY } from './roles.decorator.js';

// This app has no separate isAdmin flag, just the role string — so the
// role key 'admin' itself is the bypass, checked ahead of every
// route-specific @Roles(...) requirement. App-wide: any future
// @Roles(...) route gets this for free.
const ADMIN_ROLE_KEY = 'admin';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly currentUserService: CurrentUserService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requiredRoles = this.reflector.getAllAndOverride<string[]>(
      ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!requiredRoles || requiredRoles.length === 0) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    // Same lazy-upsert this app already does for entered_by/updated_by —
    // a role check on a route this caller has never hit before still
    // works, it just creates their local mirror row first.
    const role = await this.currentUserService.resolveRole(request);
    if (role === ADMIN_ROLE_KEY) return true;
    if (!requiredRoles.includes(role)) {
      throw new ForbiddenException(
        `This action requires one of: ${requiredRoles.join(', ')}`,
      );
    }
    return true;
  }
}
