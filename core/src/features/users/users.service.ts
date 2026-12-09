import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { AuthAdminClient } from '../../common/auth/auth-admin.client.js';
import { PaginatedResult } from '../../common/dto/paginated-result.dto.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';

export interface UserDto {
  id: string;
  email: string;
  fullName: string;
  role: string;
  isActive: boolean;
}

const ADMIN_ROLE = 'admin';

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly authAdmin: AuthAdminClient,
  ) {}

  // status filters this app's own mirror (kept in sync by
  // UserConsumerService from auth/'s outbox) — same as
  // jsw-kol-backend/core's GET /users?status=pending, no live call to
  // auth/ needed just to list who's waiting.
  async list(params: {
    status?: 'pending' | 'active';
    page: number;
    limit: number;
  }): Promise<PaginatedResult<UserDto>> {
    const where: Prisma.UserWhereInput = {};
    if (params.status === 'pending') where.isActive = false;
    if (params.status === 'active') where.isActive = true;

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        orderBy: { email: 'asc' },
        skip: (params.page - 1) * params.limit,
        take: params.limit,
      }),
      this.prisma.user.count({ where }),
    ]);
    return new PaginatedResult(
      rows.map((r) => this.toDto(r)),
      total,
      params.page,
      params.limit,
    );
  }

  // Activates the account in auth/ so it can log in at all. If `role` is
  // given, also assigns it here immediately instead of leaving the person
  // at role='unknown' until an admin comes back after their first login.
  // No self/admin guard here — re-approving an already-active admin (e.g.
  // one that got deactivated some other way) is harmless, and approve can
  // only ever target a row that isn't an active admin being attacked.
  async approve(id: string, role?: string): Promise<UserDto> {
    const existing = await this.requireLinkedAuthUser(id, 'approve');
    return this.applyActiveState(existing, true, role);
  }

  // Deactivates the account in auth/ so it can no longer log in — kept,
  // not deleted. Can't target yourself (no self-service "undo" if the
  // call was a mistake — same reasoning as resetPassword's self-block)
  // or another admin (there's no way back in through this UI once the
  // only other admins are locked out too) — neither restriction exists in
  // jsw-kol-backend/core, which this otherwise mirrors; added here since
  // this app has no superuser escape hatch besides direct DB access.
  async deactivate(id: string, actorId: string): Promise<UserDto> {
    this.assertNotSelf(id, actorId, 'Admins cannot deactivate their own account here');
    const existing = await this.requireLinkedAuthUser(id, 'deactivate');
    this.assertNotAdmin(existing, "Can't deactivate another admin's account");
    return this.applyActiveState(existing, false);
  }

  async setRole(id: string, role: string): Promise<UserDto> {
    await this.findById(id);
    const row = await this.prisma.user.update({ where: { id }, data: { role } });
    return this.toDto(row);
  }

  // Admins reset other staff's forgotten passwords here; resetting your
  // own account this way isn't supported — self-service change-password
  // lives in auth/ (ChangePasswordView), and disallowing it here keeps this
  // endpoint's purpose (helping *other* locked-out users) unambiguous — same rule as
  // jsw-kol-backend/core's resetPassword. Also can't target another admin,
  // same reasoning as deactivate above.
  async resetPassword(id: string, actorId: string): Promise<{ temporaryPassword: string }> {
    this.assertNotSelf(id, actorId, 'Admins cannot reset their own password here');
    const existing = await this.requireLinkedAuthUser(id, 'reset their password');
    this.assertNotAdmin(existing, "Can't reset another admin's password");
    return this.authAdmin.resetPassword(existing.authUserId);
  }

  // is_active lives in auth/, not here — it's what actually gates login,
  // so approve/deactivate must tell auth/ first. Our own `isActive` column
  // is just a synced mirror kept in step for reads; the outbox event
  // auth/ fires on save will re-confirm the same value. Takes the already-
  // resolved row (see requireLinkedAuthUser) so approve/deactivate each
  // fetch it exactly once, guards included.
  private async applyActiveState(
    existing: { id: string; authUserId: number },
    isActive: boolean,
    role?: string,
  ): Promise<UserDto> {
    // Deactivating tolerates auth/'s row already being gone (see
    // AuthAdminClient#setActive) — approving one that's gone doesn't make
    // sense, so that direction still throws on a 404.
    const authState = await this.authAdmin.setActive(
      existing.authUserId,
      isActive,
      !isActive,
    );
    if (authState === null) {
      this.logger.warn(
        `auth/ has no user ${existing.authUserId} — deactivating core row ${existing.id} locally anyway`,
      );
    }
    const row = await this.prisma.user.update({
      where: { id: existing.id },
      data: { isActive, ...(role ? { role } : {}) },
    });
    return this.toDto(row);
  }

  private assertNotSelf(targetId: string, actorId: string, message: string): void {
    if (targetId === actorId) throw new BadRequestException(message);
  }

  private assertNotAdmin(target: { role: string }, message: string): void {
    if (target.role === ADMIN_ROLE) throw new ForbiddenException(message);
  }

  private async findById(id: string) {
    const row = await this.prisma.user.findUnique({ where: { id } });
    if (!row) throw new NotFoundException(`User ${id} not found`);
    return row;
  }

  // Only fails for a row CurrentUserService created lazily from a JWT
  // before any outbox event for this user ever arrived — in practice a
  // pending registration always reaches this app via the outbox first, so
  // this is a defensive guard, not an expected path.
  private async requireLinkedAuthUser(id: string, action: string) {
    const existing = await this.findById(id);
    if (existing.authUserId === null) {
      throw new ConflictException(`User ${id} has no linked auth/ account yet — can't ${action}`);
    }
    return { ...existing, authUserId: existing.authUserId };
  }

  private toDto(row: {
    id: string;
    email: string;
    fullName: string;
    role: string;
    isActive: boolean;
  }): UserDto {
    return {
      id: row.id,
      email: row.email,
      fullName: row.fullName,
      role: row.role,
      isActive: row.isActive,
    };
  }
}
