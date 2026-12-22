# Auth and tenancy: how to run and try it

## First-time setup

```bash
cp .env.example .env            # then set real-looking dev values; never commit .env
docker compose --env-file .env -f infra/compose/compose.base.yml -f infra/compose/compose.dev.yml --profile core up -d
pnpm db:migrate                 # needs MIGRATOR_DATABASE_URL, APP_DB_PASSWORD, WORKER_DB_PASSWORD in .env
docker compose --env-file .env -f infra/compose/compose.base.yml -f infra/compose/compose.dev.yml --profile core --profile apps up -d --build api
```

The migrator must be a **superuser** (the compose `POSTGRES_USER` is) because migration 0002 creates `auth_lookup`,
a role with BYPASSRLS. The api itself connects as `app_rw`, which cannot bypass RLS.

## Try the flow

Emails go to Mailpit at http://localhost:8025.

1. `POST /api/auth/sign-up/email` `{email, password (12+ chars), name}`: sends a verification email.
2. Open the link in the email: verifies and signs in (cookie set).
3. `POST /v1/tenants` `{name}`: creates the company; you are its owner.
4. Owners and admins must enable 2FA before using company routes: `POST /api/auth/two-factor/enable` `{password}`, scan the `totpURI`,
   then `POST /api/auth/two-factor/verify-totp` `{code}`.
5. `POST /v1/invitations` `{email, role: admin|member|viewer}`; the invitee signs up, then `POST /v1/invitations/accept` `{token}`.
6. `POST /v1/api-keys` `{name, scopes}` returns the key once; use it as `Authorization: Bearer sh_...` on `GET /v1/whoami`.

Browser calls must send an `Origin` header equal to `WEB_ORIGIN` (Better Auth's CSRF check).

## Tests

```bash
pnpm test                # unit tests, no database
pnpm test:integration    # needs the compose Postgres (profile core); builds throwaway databases
```

Run `pnpm test:integration` before every merge: CI is deferred (ADR-015) and this suite is the tenant-isolation proof.
