# auth

Identity service for jsw-dashboard-backend. Email + password accounts,
OAuth2 Authorization Code + PKCE (django-oauth-toolkit) minting an OIDC
`id_token`. Knows nothing about roles, departments, or any other business
data; that's `../core`'s job (see its `users` table and `UsersController`).

Not a copy of jsw-kol-backend/auth wholesale — no external IdP federation
(Microsoft/Atlassian), no `kol-register`. But it *is* the same core OAuth2
mechanism, on purpose: `jsw-dashboard-frontend` already ships a working
PKCE client (`src/shared/lib/auth/oauth-client.ts`) built against that
exact contract, and this service exists to be what it talks to.

Self-register is open (`/auth/api/v1/register/`), but a new account
starts inactive and can't log in until an admin approves it. Approval is
an **admin action in `../core`** (`UsersController`'s `GET /users/pending`
/ `POST /users/pending/approve`), which calls this service's internal
endpoints below server-to-server — it does not happen through
`/auth/admin/` day to day (that's still there for break-glass account
management and for creating the OAuth2 `Application` below).

## Cookies and CORS

Cookie/CORS-related settings are copied from jsw-kol-backend/auth's own
values, not re-derived — that service already solved "frontend and auth
on different localhost ports" once. Two things worth knowing if this ever
needs touching:

- **`SameSite=Lax` is correct here, not `None`.** SameSite is a *site*
  (registrable domain) check, not an *origin* one — port doesn't count,
  so `localhost:5175` and `localhost:8000` are same-site.
  `SESSION_COOKIE_DOMAIN=localhost` is what makes that sharing actually
  happen. `None` was tried first and caused a real bug: `SameSite=None`
  cookies are rejected by the browser outright unless also `Secure`, and
  even with `Secure=True` this stops working the moment any client
  connects via a hostname other than literally `localhost`. Only a real
  (non-localhost) deployment across genuinely different domains needs
  `None` + `Secure` — override both via env there.
- **`CSRF_TRUSTED_ORIGINS` must list the frontend's origin**, separately
  from `CORS_ALLOWED_ORIGINS` — Django's CSRF middleware does its own
  cross-origin check on `POST /signin/` independent of CORS or cookies,
  and rejects the request outright if the caller's origin isn't listed
  here, regardless of how the cookies are configured.

### Railway / cross-site HTTPS deployments

Configure these variables on the auth service:

```dotenv
TRUST_PROXY_HTTPS=True
CSRF_TRUSTED_ORIGINS=https://auth.example.com,https://frontend.example.com
CORS_ALLOWED_ORIGINS=https://frontend.example.com
SESSION_COOKIE_DOMAIN=
SESSION_COOKIE_SECURE=True
CSRF_COOKIE_SECURE=True
SESSION_COOKIE_SAMESITE=None
CSRF_COOKIE_SAMESITE=None
COOKIES_SECURE=True
COOKIES_SAMESITE=None
OIDC_ISS_ENDPOINT=https://auth.example.com
```

Use the real origins (scheme and hostname, no path); include each allowed
preview origin explicitly. Keep `SESSION_COOKIE_DOMAIN` explicitly empty
for host-only cookies: removing the variable restores the local `localhost`
default. `None` above is the literal SameSite string, not an unset variable.
Enable `TRUST_PROXY_HTTPS` only when the ingress proxy overwrites
`X-Forwarded-Proto`; it makes Django recognize the original HTTPS request
without disabling CSRF checks. The issuer must still match core's
`AUTH_JWT_ISSUER`.

After deploying code/config changes, clear stale auth cookies and reload the
login form before submitting it again. Browsers may still block cross-site
cookies; same-site custom frontend/auth domains are more reliable.

### Diagnosing production login errors

Keep `DEBUG=False` in production. HTTP 500 request errors and their
tracebacks are written to stderr, visible in Railway's auth service
**Deploy Logs**, while clients receive the generic error page. Existing
Django logging is retained; the additional handler only runs when debug
is disabled and does not dump request headers or form data.

After deploying this code, reload the login form to get a fresh CSRF token,
reproduce the error once, and inspect the logs at that timestamp. Redact
credentials, database connection details, and personal data from any
exception messages before sharing them.

The Docker image starts Gunicorn; it does not run database migrations.
Configure the auth service's Railway **Pre-deploy Command** as
`python manage.py migrate --noinput` before first use and when deploying
new migrations. Verify `DATABASE_*` references point to the intended auth
database/schema. Do not reset the database or run seed repeatedly to
diagnose a login error. A successful JWKS response does not verify the
database or admin login.

## Setup

```bash
uv sync
cp .env.example .env   # fill in DATABASE_*, CORS_ALLOWED_ORIGINS, CSRF_TRUSTED_ORIGINS, INTERNAL_SERVICE_SECRET

# RS256 keypair this service signs id_tokens with (path set by OIDC_KEY_PATH)
openssl genrsa -out oidc.key 2048

uv run python manage.py migrate
uv run python manage.py seed   # prints a one-time password, see root README's Bootstrap
uv run python manage.py runserver
```

For hosted deployments, `OIDC_RSA_PRIVATE_KEY` can hold the private key
PEM as a secret environment variable instead of mounting `oidc.key`.
Literal `\n` sequences are expanded, so a single-line secret value is also
supported. Keep this value stable across deployments so existing tokens
remain verifiable.

Every `User` save (register, activate, any `/auth/admin/` edit) also needs
a worker + beat process running to actually leave this service — see
Events below — and OAuth2 tokens need the same beat process to ever get
cleaned up:

```bash
uv run celery -A auth worker --loglevel=info
uv run celery -A auth beat --loglevel=info
```

### Registering the OAuth2 Application

One-time, per environment, via `/auth/admin/` → OAuth2 Provider →
Applications → Add (there's no seed for this — same as the old system,
this was always a manual step):

- **Client type**: `Public`
- **Authorization grant type**: `Authorization code`
- **Redirect uris**: must exactly match the frontend's
  `VITE_OAUTH_REDIRECT_URI` (e.g. `http://localhost:5175/auth/callback`)
- **Algorithm**: `RS256` — **easy to miss**, defaults to "No OIDC support"
  and every token exchange then fails with `ImproperlyConfigured: This
  application does not support signed tokens`
- **Skip authorization**: checked — the frontend has no consent screen,
  it expects `/authorize` to redirect straight back with a code once a
  session exists (see `SignInView` below)

Copy the generated **Client id** into the frontend's
`VITE_OAUTH_CLIENT_ID`.

## Endpoints

| Path                                     | Description                                                       |
| ----------------------------------------- | ------------------------------------------------------------------- |
| `/auth/admin/`                            | Django admin — break-glass account + Application management       |
| `/auth/api/v1/register/`                  | `POST {email, password, fullName}` → account, `is_active=False`    |
| `/auth/api/v1/csrf/`                      | `GET` → `{csrfToken}` — call before `/signin/`                     |
| `/auth/api/v1/signin/`                    | `POST {email, password}` → sets a session cookie (401/403 like before) |
| `/auth/o/authorize/`                      | Standard OAuth2 authorize (PKCE) — needs the session `/signin/` set |
| `/auth/o/token/`                          | Code exchange + refresh — refresh_token rides an **httpOnly cookie**, never the JSON body |
| `/auth/o/logout/`                         | `POST {client_id}` with a Bearer access token — revokes it and clears the session/cookie |
| `/auth/o/.well-known/jwks.json`           | Public key for verifying issued `id_token`s (this is `core/`'s `AUTH_JWKS_URL`) |
| `/auth/api/v1/internal/users/pending/`    | `GET`, shared-secret only — called by `core/`'s `UsersController`  |
| `/auth/api/v1/internal/users/activate/`   | `POST {email}`, shared-secret only — ditto                        |

The `internal/` routes check `X-Internal-Secret` against
`INTERNAL_SERVICE_SECRET`, not a user session — they're meant to be called
by `core/` alone, never by a frontend directly.

`id_token` claims: `sub`, `email`, `name`, `iat`, `exp`, `iss`, `aud`. No
role claim — `core/` owns role assignment entirely on its own side.

## Events

Ported from jsw-kol-backend/auth's `outbox/` app — the same transactional-
outbox pattern, same beat-polling design, just repointed at this service's
own `User` model and a separate RabbitMQ exchange (`dashboard.events`, not
`kol.events`, so the two never mix even though both currently run against
the same broker). Beat also runs `auth.tasks.clear_tokens` every 10
minutes (`oauth2_provider.models.clear_expired()`) — real OAuth2
Grant/AccessToken/RefreshToken rows accumulate in this DB now, same as
the old system's did.

Every `User` save fires a `post_save` signal (`outbox/signals.py`) that
writes an `OutboxEvent` row in the same DB transaction — register, an
admin activating a pending account, or any `/auth/admin/` edit all produce
one, so nothing is ever lost even if the process crashes right after
commit. `outbox.tasks.process_outbox_messages`, run by beat every 10s,
is the only thing that ever reads unpublished rows and pushes them to
RabbitMQ (topic exchange `dashboard.events`, routing key
`auth.<event_type>`, persistent, retried on publish failure).

| event_type     | Fires on                                    |
| -------------- | -------------------------------------------- |
| `user.created` | `/auth/api/v1/register/`                     |
| `user.updated` | activation, any other save (e.g. admin edit) |
| `user.deleted` | a `User` row being deleted                    |

Nothing in this repo consumes these yet — `core/` talks to `auth/`
synchronously instead (see `AuthAdminClient`). This exists for a future
consumer (e.g. a notifications service) that needs reliable delivery of
identity events without polling `auth/`'s own API.
