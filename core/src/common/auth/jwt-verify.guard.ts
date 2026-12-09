// Verifies the Bearer JWT against the sibling auth/ service's JWKS. This
// service never issues tokens; it only validates ones minted by auth/.
// AUTH_AUDIENCE (optional, comma-separated) checks the id_token's `aud`
// against the known OAuth2 Application client_id(s) registered on auth/ —
// mirrors jsw-kol-backend/core's own JwtVerifyService exactly.
import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { JWTPayload } from 'jose';
import { createRemoteJWKSet, errors, jwtVerify } from 'jose';
import { IS_PUBLIC_KEY } from './public.decorator.js';

const JWKS_INFRA_ERRORS = new Set<string>([
  errors.JWKSTimeout.code,
  errors.JWKSNoMatchingKey.code,
]);

const CLOCK_TOLERANCE_SECONDS = 10;

// What every route handler can assume once this guard has run — `user` is
// the decoded payload, `token` is the raw Bearer token.
export type AuthenticatedRequest = Request & {
  user: JWTPayload;
  token: string;
};

@Injectable()
export class JwtVerifyGuard implements CanActivate {
  private readonly logger = new Logger(JwtVerifyGuard.name);
  private readonly jwks: ReturnType<typeof createRemoteJWKSet>;
  private readonly issuer: string;
  private readonly audience?: string[];

  constructor(
    config: ConfigService,
    private readonly reflector: Reflector,
  ) {
    this.jwks = createRemoteJWKSet(
      new URL(config.getOrThrow<string>('AUTH_JWKS_URL')),
    );
    this.issuer = config.getOrThrow<string>('AUTH_JWT_ISSUER');
    const rawAudience = config.get<string>('AUTH_AUDIENCE');
    this.audience = rawAudience
      ? rawAudience.split(',').map((aud) => aud.trim())
      : undefined;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ])) {
      return true;
    }

    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: JWTPayload; token?: string }>();
    const token = this.extractBearerToken(request);
    if (!token) {
      throw new UnauthorizedException('Missing bearer token');
    }

    request.user = await this.verify(token);
    request.token = token;
    return true;
  }

  private async verify(token: string): Promise<JWTPayload> {
    try {
      const { payload } = await jwtVerify(token, this.jwks, {
        issuer: this.issuer,
        algorithms: ['RS256'],
        clockTolerance: CLOCK_TOLERANCE_SECONDS,
        ...(this.audience ? { audience: this.audience } : {}),
      });
      return payload;
    } catch (error) {
      const code = error instanceof errors.JOSEError ? error.code : undefined;
      const message = error instanceof Error ? error.message : String(error);

      if (code === undefined || JWKS_INFRA_ERRORS.has(code)) {
        this.logger.error(`JWKS verification infrastructure error: ${message}`);
      } else {
        this.logger.warn(`Token verification failed: ${message}`);
      }

      throw new UnauthorizedException('Invalid or expired token');
    }
  }

  private extractBearerToken(request: Request): string | null {
    const header = request.headers.authorization;
    if (!header?.startsWith('Bearer ')) return null;
    return header.slice('Bearer '.length).trim() || null;
  }
}
