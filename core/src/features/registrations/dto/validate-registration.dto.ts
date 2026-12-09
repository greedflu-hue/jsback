import { IsIn } from 'class-validator';
import { STAFF_ROLE_KEYS } from '../staff-roles.js';

export class ValidateRegistrationDto {
  @IsIn(STAFF_ROLE_KEYS)
  position: string;
}
