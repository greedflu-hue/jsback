import { SetMetadata } from '@nestjs/common';

// Opt-out of the global JwtVerifyGuard (see jwt-verify.module.ts) for a
// route that authenticates some other way instead — currently just
// RegistrationsController, which checks InternalSecretGuard instead of a
// user JWT.
export const IS_PUBLIC_KEY = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
