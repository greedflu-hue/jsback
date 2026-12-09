import { Body, ConflictException, Controller, Get, Patch, Req } from '@nestjs/common';
import { AuthAdminClient } from '../../common/auth/auth-admin.client.js';
import { CurrentUserService } from '../../common/auth/current-user.service.js';
import type { AuthenticatedRequest } from '../../common/auth/jwt-verify.guard.js';
import { UpdateMeDto } from './dto/update-me.dto.js';

export interface MeDto {
  email: string;
  fullName: string;
  // null for accounts whose name was only ever stored as one string —
  // fall back to fullName.
  firstName: string | null;
  lastName: string | null;
  role: string;
  // There's no separate department column anywhere in this schema — role
  // IS the department here (e.g. "marketing", "sales"), same string as
  // `role` above. Exposed under both names so the frontend's Profile page
  // can read it as "department" without caring that it's really just role.
  department: string;
}

// Self-profile for the frontend — lets it gate role-restricted UI and
// populate the Profile page. Same lazy-mirror upsert as everywhere else
// in this app (see CurrentUserService) — hitting this the very first time
// still works, just with role='unknown' until an admin sets it (see
// UsersController).
@Controller('me')
export class MeController {
  constructor(
    private readonly currentUserService: CurrentUserService,
    private readonly authAdmin: AuthAdminClient,
  ) {}

  @Get()
  async getMe(@Req() request: AuthenticatedRequest): Promise<MeDto> {
    const user = await this.currentUserService.resolveUser(request);
    return {
      email: user.email,
      fullName: user.fullName,
      firstName: user.firstName,
      lastName: user.lastName,
      role: user.role,
      department: user.role,
    };
  }

  // Self-service edit — name fields only, see update-me.dto.ts and
  // CurrentUserService.updateName for why nothing else is here.
  @Patch()
  async updateMe(
    @Req() request: AuthenticatedRequest,
    @Body() body: UpdateMeDto,
  ): Promise<MeDto> {
    const current = await this.currentUserService.resolveUser(request);
    // No auth/ id yet = no outbox event has arrived for this row, so there's
    // nothing to relay the edit to; refuse rather than save a name auth/
    // would later overwrite.
    if (current.authUserId === null) {
      throw new ConflictException('Account is not synced with auth yet');
    }
    // first/last given → fullName is derived from them; fullName alone →
    // the old single-field edit, first/last left as they were.
    const names =
      body.firstName !== undefined || body.lastName !== undefined
        ? (() => {
            const firstName = body.firstName ?? current.firstName ?? '';
            const lastName = body.lastName ?? current.lastName ?? '';
            return { firstName, lastName, fullName: `${firstName} ${lastName}`.trim() };
          })()
        : { fullName: body.fullName ?? current.fullName };
    // auth/ rejects empty strings, and first/last can legitimately still be
    // empty here (account never had a split name) — send only what's set.
    await this.authAdmin.setName(
      current.authUserId,
      Object.fromEntries(Object.entries(names).filter(([, v]) => v)) as typeof names,
    );
    const user = await this.currentUserService.updateName(request, names);
    return {
      email: user.email,
      fullName: user.fullName,
      firstName: user.firstName,
      lastName: user.lastName,
      role: user.role,
      department: user.role,
    };
  }
}
