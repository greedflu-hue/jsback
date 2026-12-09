// The role keys a self-registering user may request — mirrors
// jsw-dashboard-frontend's STAFF_ROLES (shared/api/users.ts) exactly, since
// the register form's "Position" select and User Management's role select
// are the same list. 'admin' and 'kol' aren't here on purpose: neither is
// self-assignable at registration.
export const STAFF_ROLE_KEYS = [
  'marketing',
  'marketing_manager',
  'director',
  'accounting',
  'fda',
  'import',
  'sales',
  'bd',
  'hr',
  'operations',
  'warehouse',
] as const;
