# jsw-dashboard-backend

JSW Sales Ops dashboard — daily sales, official/affiliate live, content,
KOL performance, promotions, targets, and notifications across 7 brands.
All data comes from Excel imports; this repo has no dependency on
jsw-kol-backend for data or identity.

Replaces `jsw-sales-ops` (left untouched on disk as a rollback fallback —
see its own history for the version that depended on jsw-kol-backend).

## Structure

Two sibling top-level folders, same shape as jsw-kol-backend's own
`auth/` + `core/` split:

- **`auth/`** — Django identity service. Email+password accounts, OAuth2
  Authorization Code + PKCE (django-oauth-toolkit) minting an OIDC
  `id_token` — the exact contract `jsw-dashboard-frontend`'s
  `oauth-client.ts` already speaks. Self-register is open but starts a
  pending account — an admin approves it from `core/` (see below), not
  through this service directly. No external SSO federation. Owns no
  business data. Needs a Celery worker + beat alongside it (OAuth2 token
  cleanup + transactional-outbox events to RabbitMQ — see
  `auth/README.md`'s Endpoints/Events sections).
- **`core/`** — the business logic API (NestJS v11/Prisma) + a live-reminder
  worker. Verifies JWTs from `auth/`'s JWKS (`AUTH_AUDIENCE` pins it to a
  known client_id too). Role/permissions are owned entirely here (`users`
  table, admin-only `UsersController`, which also proxies
  pending-registration approval into `auth/`), not by `auth/`. Also runs
  a RabbitMQ consumer (`features/user-consumer/`, same exchange/queue
  shape as jsw-kol-backend/core's own `UserconsumerController`) that
  syncs `fullName`/`isActive` from `auth/`'s outbox events in near-real-
  time — `role` is never touched by it, only `UsersController` ever sets
  that. Needs `RABBITMQ_URL` reachable at boot.
- **Excel importer** (part of `core/`) — runs in-process in `core/src/features/importer/`
  (TS parsers under `parsers/`); the old Python `clean_*.py` scripts and the
  top-level `importer/` folder were removed (commit `9e867d3`). Sample brand
  workbooks for local testing go in `core/source_data/` (gitignored); wipe
  import output between test uploads with `core/scripts/reset_import_data.sql`.

## Running locally

Each of `auth/` and `core/` has its own database and its own `.env` (see
each folder's own README/`.env.example`) — start `auth/` first (plus its
Celery worker + beat), register its OAuth2 `Application` (see
`auth/README.md` — one-time, by hand, per environment), point `core/`'s
`AUTH_JWKS_URL`/`AUTH_JWT_ISSUER`/`AUTH_INTERNAL_BASE_URL`/
`AUTH_INTERNAL_SECRET` at it, then start `core/`. A RabbitMQ broker also
needs to be reachable at `auth/`'s `CELERY_BROKER_URL` before then.

## Hosted deployment

The backend can run on Railway with PostgreSQL hosted by Supabase. Use the
Supabase **Session Pooler** connection string (IPv4) with `sslmode=require`.
Keep application tables out of Supabase's exposed `public` API schema:
create `jsw_auth` and `jsw_core` schemas, set `auth/`'s
`DATABASE_SCHEMA=jsw_auth`, and add `schema=jsw_core` to `core/`'s
`DATABASE_URL`. Run the app services and RabbitMQ on Railway; the auth
service also needs a Celery worker and beat process. Configure production
frontend origins, OAuth redirect URI, and secrets in Railway variables,
never in source control.

## Design docs referenced from comments

Code comments cite three design documents that are **not in this repo**:

- `schema.dbml` — original ER diagram; `core/prisma/schema_findings.dbml` is
  the closest in-repo copy.
- `System_Design_Reference.md` — original system design / blocker table.
- `jsw-sales-ops/docs/BACKEND_PLAN.md` — day-by-day scope-cut log, in the
  sibling `jsw-sales-ops` repo (see also `core/docs/PLAN.md`).

The first two are only kept locally (not versioned anywhere); ask the team
for the current copy before relying on a "see System_Design_Reference.md"
comment.

## Bootstrap

Self-register + admin-approve (see `auth/README.md`) has one gap by
construction: the very first admin has nobody to approve them. Ported
from jsw-kol-backend/auth's own `seed.py --admin` (same shape — creates
one fixed-email superuser with a random generated password, printed once,
never overwrites an existing account) plus a `core/`-side counterpart
that old system never had, since role lives entirely over here now:

```bash
cd auth && uv run python manage.py seed
# → prints "Created superuser: admin@dashboard.local / <random password>"

cd ../core && pnpm bootstrap:admin
# → sets role=admin for that same email in this app's own DB
```

Run both once per environment. `admin@dashboard.local` can then log in
and use `UsersController` normally to approve everyone else.
