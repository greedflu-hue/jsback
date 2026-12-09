import { Body, Controller, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { PaginatedResult } from '../../common/dto/paginated-result.dto.js';
import { CurrentUserService } from '../../common/auth/current-user.service.js';
import type { AuthenticatedRequest } from '../../common/auth/jwt-verify.guard.js';
import { Roles } from '../../common/auth/roles.decorator.js';
import { RolesGuard } from '../../common/auth/roles.guard.js';
import { ApproveUserDto } from './dto/approve-user.dto.js';
import { ListUsersQueryDto } from './dto/list-users-query.dto.js';
import { SetRoleDto } from './dto/set-role.dto.js';
import { UsersService, type UserDto } from './users.service.js';

// Admin-only user management. Two separate stores meet here: auth/ owns
// is_active (self-registered, pending admin approval) and this app owns
// role (no external source for it at all — see CurrentUserService). A
// brand-new registration only ever exists in auth/ until it's approved and
// the person logs in once, so "pending" always comes from auth/, never
// from this app's own `users` table — but is_active is synced into that
// table by UserConsumerService, so this controller never calls auth/ just
// to list who's pending.
//
// Routes mirror jsw-kol-backend/core's AdminUserController: `status` query
// param (not a separate /pending route), PATCH .../:id/approve (not POST),
// id-keyed (not email-keyed) throughout — see auth-admin.client.ts and
// users.service.ts for the matching change on the auth/-call side.
@UseGuards(RolesGuard)
@Roles('admin')
@Controller('users')
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly currentUser: CurrentUserService,
  ) {}

  @Get()
  list(@Query() query: ListUsersQueryDto): Promise<PaginatedResult<UserDto>> {
    return this.users.list({
      status: query.status,
      page: query.page,
      limit: query.limit,
    });
  }

  @Patch(':id/approve')
  approve(@Param('id') id: string, @Body() body: ApproveUserDto): Promise<UserDto> {
    return this.users.approve(id, body.role);
  }

  @Patch(':id/deactivate')
  async deactivate(
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<UserDto> {
    const actorId = await this.currentUser.resolveId(request);
    return this.users.deactivate(id, actorId);
  }

  @Patch(':id')
  setRole(@Param('id') id: string, @Body() body: SetRoleDto): Promise<UserDto> {
    return this.users.setRole(id, body.role);
  }

  @Post(':id/reset-password')
  async resetPassword(
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ temporaryPassword: string }> {
    const actorId = await this.currentUser.resolveId(request);
    return this.users.resetPassword(id, actorId);
  }
}
