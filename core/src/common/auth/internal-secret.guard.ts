import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';

// Shared-secret check for the one caller allowed to hit RegistrationsController
// without a user JWT: auth/'s own RegisterView. Same trust model as auth/'s
// _check_internal_secret (views.py) — reuses AUTH_INTERNAL_SECRET (already
// configured identically in both services for AuthAdminClient's calls the
// other direction) rather than adding a second secret just for this one.
@Injectable()
export class InternalSecretGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const provided = request.headers['x-internal-secret'];
    const expected = this.config.getOrThrow<string>('AUTH_INTERNAL_SECRET');
    if (!expected || provided !== expected) {
      throw new UnauthorizedException('Not authorized');
    }
    return true;
  }
}
