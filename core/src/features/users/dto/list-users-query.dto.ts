import { IsIn, IsOptional } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';

// Mirrors jsw-kol-backend/core's GET /users?status=... filter (a query
// param on the plain list, not a separate /users/pending route) — this app
// has no `type`/`search`/`sort`/pagination params to match since it has no
// staff-vs-kol account split or admin user list large enough to need them.
export class ListUsersQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsIn(['pending', 'active'])
  status?: 'pending' | 'active';
}
