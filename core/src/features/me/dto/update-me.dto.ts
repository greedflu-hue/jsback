import { IsOptional, IsString, Length } from 'class-validator';

// Name fields only — email is identity (changing it means a different JWT
// subject) and role/department is deliberately admin-only everywhere
// else in this app (see users.schema.prisma, UsersController's
// @Roles('admin')); a self-service endpoint can't be the one place that
// invariant doesn't hold.
//
// Send firstName + lastName (fullName is then derived from them), or just
// fullName for the old single-field behaviour.
export class UpdateMeDto {
  @IsOptional()
  @IsString()
  @Length(1, 255)
  firstName?: string;

  @IsOptional()
  @IsString()
  @Length(1, 255)
  lastName?: string;

  @IsOptional()
  @IsString()
  @Length(1, 255)
  fullName?: string;
}
