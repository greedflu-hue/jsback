import { IsOptional, IsString, Length } from 'class-validator';

// id comes from the route (PATCH /users/:id/approve), not the body —
// matches jsw-kol-backend/core's id-keyed PATCH /users/:id/approve.
export class ApproveUserDto {
  // Optional: assign a role in the same call instead of waiting for the
  // user's first login + a separate PATCH /users/:id.
  @IsOptional()
  @IsString()
  @Length(1, 50)
  role?: string;
}
