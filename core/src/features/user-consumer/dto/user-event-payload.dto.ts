import { Expose } from 'class-transformer';
import { IsBoolean, IsDateString, IsEmail, IsInt, IsOptional, IsString } from 'class-validator';

/**
 * Shape of auth/'s outbox event, published to `auth.user.created` and
 * `auth.user.updated` — field names mirror the Django producer's
 * snake_case payload (outbox/signals.py's handle_user_save) via @Expose
 * name mapping. Smaller than jsw-kol-backend/core's own UserEventPayloadDto
 * still — no username/kol_profile, because auth/ doesn't know about any of
 * that. roleKey is the one field that *is* shared with that DTO, but only
 * ever as a self-registration's requested (and core-validated) role — see
 * its own comment below.
 */
export class UserEventPayloadDto {
  @Expose({ name: 'id' })
  @IsInt()
  id: number;

  @Expose({ name: 'email' })
  @IsEmail()
  email: string;

  @Expose({ name: 'full_name' })
  @IsString()
  fullName: string;

  // Optional: events from before auth/ split the name (or accounts made
  // with only a fullName) carry '' or nothing — stored as null in core.
  @Expose({ name: 'first_name' })
  @IsOptional()
  @IsString()
  firstName?: string | null;

  @Expose({ name: 'last_name' })
  @IsOptional()
  @IsString()
  lastName?: string | null;

  @Expose({ name: 'is_active' })
  @IsBoolean()
  isActive: boolean;

  @Expose({ name: 'is_staff' })
  @IsBoolean()
  isStaff: boolean;

  @Expose({ name: 'is_superuser' })
  @IsBoolean()
  isSuperuser: boolean;

  @Expose({ name: 'date_joined' })
  @IsOptional()
  @IsDateString()
  dateJoined?: string | null;

  @Expose({ name: 'last_login' })
  @IsOptional()
  @IsDateString()
  lastLogin?: string | null;

  // Set only on the 'created' event for a self-registration that went
  // through RegistrationsController#validate (see auth/'s RegisterView) —
  // absent on 'updated' events and on accounts created any other way
  // (admin seed, etc). handleUserCreated uses it as the row's initial role
  // instead of UNKNOWN_ROLE; never touched on update.
  @Expose({ name: 'role_key' })
  @IsOptional()
  @IsString()
  roleKey?: string | null;

  @Expose({ name: 'timestamp' })
  @IsDateString()
  timestamp: string;
}

/** Shape of auth/'s outbox event published to `auth.user.deleted` — the
 * producer sends a slimmer payload for this one, just enough to identify
 * the user and when. */
export class UserDeletedEventPayloadDto {
  @Expose({ name: 'id' })
  @IsInt()
  id: number;

  @Expose({ name: 'email' })
  @IsEmail()
  email: string;

  @Expose({ name: 'timestamp' })
  @IsDateString()
  timestamp: string;
}
