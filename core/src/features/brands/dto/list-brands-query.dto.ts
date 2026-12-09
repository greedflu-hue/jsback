import { IsIn, IsOptional } from 'class-validator';

// Mirrors users' ListUsersQueryDto — a status filter on the plain list
// instead of a separate route. No param (the default every other caller
// already relies on — Dashboard, Today's Focus, the importer's brand
// picker) keeps returning active-only, so adding this param can't change
// behavior anywhere that doesn't ask for it.
export class ListBrandsQueryDto {
  @IsOptional()
  @IsIn(['active', 'archived', 'all'])
  status?: 'active' | 'archived' | 'all';
}
