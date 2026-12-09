import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import type { User } from '../../generated/prisma/client.js';
import type { AuthenticatedRequest } from './jwt-verify.guard.js';

// Fallback role for a brand-new user row — nobody's local identity system
// (auth/) knows about departments/roles, only email+password. An admin
// assigns a real role afterwards; this is just a visible placeholder in
// the meantime. Not a real department key, so it's easy to spot.
const UNKNOWN_ROLE = 'unknown';

// This app has no identity system of its own — `users` is just a passive
// mirror upserted from the JWT (minted by the sibling auth/ service) the
// first time a caller writes anything (see users.schema.prisma), so
// entered_by/updated_by FKs have something to point at. auth/'s JWT
// carries `email`/`name` only — no role claim — so `role` is never touched
// here after the row is first created; it's set directly by an admin via
// a separate endpoint.
@Injectable()
export class CurrentUserService {
  constructor(private readonly prisma: PrismaService) {}

  async resolveId(request: AuthenticatedRequest): Promise<string> {
    return (await this.upsertUser(request)).id;
  }

  // Used by RolesGuard for routes gated with @Roles(...) — same lazy-mirror
  // upsert as resolveId, just handing back the role instead of the id.
  async resolveRole(request: AuthenticatedRequest): Promise<string> {
    return (await this.upsertUser(request)).role;
  }

  // Used by MeController — the full mirrored row, for when more than just
  // the id or role is needed.
  async resolveUser(request: AuthenticatedRequest): Promise<User> {
    return this.upsertUser(request);
  }

  // Used by MeController's PATCH /me — the name fields a user can edit
  // about themselves (see update-me.dto.ts for why only these). The
  // controller has already relayed the edit to auth/ and passes the final
  // triple; this just updates the local mirror right away instead of
  // waiting for the outbox event. Safe without the lazy-mirror upsert
  // first: a PATCH only happens after a GET already created the row.
  async updateName(
    request: AuthenticatedRequest,
    data: { firstName?: string; lastName?: string; fullName: string },
  ): Promise<User> {
    const email = request.user.email;
    if (typeof email !== 'string' || !email) {
      throw new Error('JWT is missing an email claim');
    }
    return this.prisma.user.update({ where: { email }, data });
  }

  private async upsertUser(request: AuthenticatedRequest): Promise<User> {
    const email = request.user.email;
    const name = request.user.name;
    if (typeof email !== 'string' || !email) {
      throw new Error('JWT is missing an email claim');
    }

    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) {
      // Neither role NOR fullName is touched here once the row exists —
      // role because it's deliberately admin-only (see the module doc
      // comment), fullName because a user can now edit it themselves via
      // PATCH /me (see updateName above); re-syncing it from the JWT's
      // `name` claim on every request would silently stomp that edit on
      // their very next API call.
      return existing;
    }

    const fullName = typeof name === 'string' && name ? name : email;
    return this.prisma.user.create({
      data: { email, fullName, role: UNKNOWN_ROLE, createdAt: new Date() },
    });
  }
}
