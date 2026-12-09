import { IsString, Length } from 'class-validator';

export class SetRoleDto {
  @IsString()
  @Length(1, 50)
  role!: string;
}
