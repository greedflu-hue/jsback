import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import {
  UserDeletedEventPayloadDto,
  UserEventPayloadDto,
} from './dto/user-event-payload.dto.js';

// Same placeholder CurrentUserService/UsersService already use for a
// brand-new row — keeping it here too so a user who registers but never
// logs in still gets a sensible default if this consumer creates their
// row first.
const UNKNOWN_ROLE = 'unknown';

const names = (p: UserEventPayloadDto) => ({
  fullName: p.fullName,
  firstName: p.firstName || null,
  lastName: p.lastName || null,
});

// role stays admin-owned after creation (see UsersController) — handleUserUpdated
// never touches it. handleUserCreated is the one exception: payload.roleKey, when
// present, is the position a self-registering user requested and core/'s own
// RegistrationsController already validated (see auth/'s RegisterView), so a brand
// new row starts there instead of at UNKNOWN_ROLE and an admin still reviews/can
// change it via the usual role select. What this consumer also closes a real gap
// on: `isActive` previously sat at its schema default (true) forever, never updated
// by anything — now it tracks auth/'s real state without waiting for that user's
// next authenticated request to CurrentUserService.
@Injectable()
export class UserConsumerService {
  private readonly logger = new Logger(UserConsumerService.name);

  constructor(private readonly prisma: PrismaService) {}

  async handleUserCreated(payload: UserEventPayloadDto): Promise<void> {
    await this.prisma.user.upsert({
      where: { email: payload.email },
      update: { ...names(payload), isActive: payload.isActive, authUserId: payload.id },
      create: {
        email: payload.email,
        ...names(payload),
        isActive: payload.isActive,
        authUserId: payload.id,
        role: payload.roleKey ?? UNKNOWN_ROLE,
      },
    });
    this.logger.log(`Synced created auth user ${payload.email}`);
  }

  async handleUserUpdated(payload: UserEventPayloadDto): Promise<void> {
    // upsert, not update — a user who registered before this consumer
    // existed (or whose 'created' event was dropped/missed) still ends
    // up with a row instead of this silently no-op-ing. Also backfills
    // authUserId for a row CurrentUserService created lazily from a JWT
    // before any outbox event for this user ever arrived.
    await this.prisma.user.upsert({
      where: { email: payload.email },
      update: { ...names(payload), isActive: payload.isActive, authUserId: payload.id },
      create: {
        email: payload.email,
        ...names(payload),
        isActive: payload.isActive,
        authUserId: payload.id,
        role: UNKNOWN_ROLE,
      },
    });
    this.logger.log(`Synced updated auth user ${payload.email}`);
  }

  async handleUserDeleted(payload: UserDeletedEventPayloadDto): Promise<void> {
    await this.prisma.user.updateMany({
      where: { email: payload.email },
      data: { isActive: false },
    });
    this.logger.log(`Synced deleted auth user ${payload.email}`);
  }
}
