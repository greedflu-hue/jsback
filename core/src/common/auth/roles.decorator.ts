import { SetMetadata } from '@nestjs/common';

export const ROLES_KEY = 'roles';

// Restricts a route to callers whose users.role (set directly by an admin
// — see users.schema.prisma) is one of the given keys. Not a JWT claim
// check — role isn't in the token itself. See RolesGuard.
export const Roles = (...roles: string[]) => SetMetadata(ROLES_KEY, roles);
