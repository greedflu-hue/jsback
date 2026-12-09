import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface AuthUserActiveState {
  id: number;
  isActive: boolean;
}

// The only place in this codebase allowed to call the sibling auth/
// service's internal (shared-secret) endpoints — mirrors kol-client.ts's
// old "one file, one allowed caller" convention, just for our own auth/
// instead of a third party. auth/ owns is_active (pending-approval state);
// core owns role — see UsersController for how the two meet.
//
// No "list pending" call here on purpose, unlike an earlier version of
// this client — core/ already mirrors is_active into its own DB via the
// outbox (UserConsumerService), same as jsw-kol-backend/core does, so
// listing pending users reads that mirror instead of asking auth/ live.
// setActive() (keyed by auth/'s own numeric User.authUserId, not email)
// mirrors jsw-kol-backend/auth's SetUserActiveView route/verb/body shape.
@Injectable()
export class AuthAdminClient {
  private readonly baseUrl: string;
  private readonly secret: string;

  constructor(config: ConfigService) {
    this.baseUrl = config.getOrThrow<string>('AUTH_INTERNAL_BASE_URL');
    this.secret = config.getOrThrow<string>('AUTH_INTERNAL_SECRET');
  }

  // notFoundOk: deactivating is supposed to land this person in "can't sign
  // in" either way, so a 404 here (the auth/ row is already gone — e.g. it
  // was deleted directly in auth/'s DB, bypassing the outbox entirely, so
  // core/'s mirror never heard about it) already satisfies that goal; null
  // tells the caller to proceed with the local update instead of 500ing on
  // a mirror row that can now never be reconciled through this call. Not
  // the default — approve() wants the opposite: flipping a row to active
  // when there's no real auth/ account behind it would be actively wrong.
  async setActive(
    authUserId: number,
    isActive: boolean,
    notFoundOk = false,
  ): Promise<AuthUserActiveState | null> {
    return this.request<AuthUserActiveState>(
      `/auth/api/v1/internal/users/${authUserId}/`,
      { method: 'PATCH', body: JSON.stringify({ isActive }) },
      notFoundOk,
    );
  }

  // Self-service name edit relayed from PATCH /me — auth/ owns names, so
  // it has to hear about the edit or its next user.updated event would
  // overwrite core's mirror with the old value.
  async setName(
    authUserId: number,
    names: { firstName?: string; lastName?: string; fullName: string },
  ): Promise<void> {
    await this.request(
      `/auth/api/v1/internal/users/${authUserId}/name/`,
      { method: 'PATCH', body: JSON.stringify(names) },
    );
  }

  async resetPassword(authUserId: number): Promise<{ temporaryPassword: string }> {
    return this.request<{ temporaryPassword: string }>(
      `/auth/api/v1/internal/users/${authUserId}/reset-password/`,
      { method: 'POST' },
    ) as Promise<{ temporaryPassword: string }>;
  }

  private async request<T>(
    path: string,
    init: RequestInit,
    notFoundOk = false,
  ): Promise<T | null> {
    const res = await fetch(new URL(path, this.baseUrl), {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        'X-Internal-Secret': this.secret,
      },
    });
    if (res.status === 404 && notFoundOk) return null;
    if (!res.ok) {
      throw new InternalServerErrorException(
        `auth/ internal request failed: ${res.status} ${path}`,
      );
    }
    return (await res.json()) as T;
  }
}
