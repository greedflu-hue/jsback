import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { InternalSecretGuard } from '../../common/auth/internal-secret.guard.js';
import { Public } from '../../common/auth/public.decorator.js';
import { ValidateRegistrationDto } from './dto/validate-registration.dto.js';

// Called synchronously by auth/'s RegisterView before it creates the
// account, so a brand-new registration's outbox event can carry a real
// role key instead of always landing at 'unknown' (see
// UserConsumerService#handleUserCreated). core/ stays the sole validator
// of role keys — auth/ never hardcodes the list itself.
@Public()
@UseGuards(InternalSecretGuard)
@Controller('registrations')
export class RegistrationsController {
  // 200, not Nest's default 201 — auth/'s RegisterView (views.py) checks
  // for exactly 200 on success, matching jsw-kol-backend/auth's own
  // core_response.status_code check.
  @Post('validate')
  @HttpCode(200)
  validate(@Body() body: ValidateRegistrationDto): { roleKey: string } {
    return { roleKey: body.position };
  }
}
