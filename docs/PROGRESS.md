# SyncHub Progress Tracker

> **Read this first in every session.** Update it at the end of every session (`/wrap`).
> Design details: [PLAN.md](PLAN.md) · Decisions: [DECISIONS.md](DECISIONS.md)

## 📍 Current focus

**M1 – Tenancy and auth** (in progress) on branch `feature/m1-tenancy-auth`, rebased onto `develop` after PR #1 (M0) merged. Not pushed yet: the rebase needs a force-push of this feature branch.

Done so far: monorepo, config + observability packages, `apps/api`, `apps/workers`, shared Dockerfile, compose `core` + `apps` + `observability` profiles (all verified). M0 is complete (CI deferred, ADR-015).

Start the local stack (from the repo root; run `cp .env.example .env` first in a fresh clone): `docker compose --env-file .env -f infra/compose/compose.base.yml -f infra/compose/compose.dev.yml --profile core up -d` (add `--profile apps --build` for api + workers, `--profile observability` for Grafana on http://localhost:3001). Host ports are set in `.env`; Postgres is on 5442 because 5432 is taken on the dev machine. After the `core` profile is up, run `pnpm db:migrate` with the `.env` database variables exported (`MIGRATOR_DATABASE_URL`, `APP_DB_PASSWORD`, `WORKER_DB_PASSWORD`, `PGBOUNCER_AUTH_PASSWORD`). It sets the role passwords, and the api cannot log in through pgbouncer until then.

Working preference: explain the design, the problem it solves and the alternatives **before** building infra, and wait for the user's go-ahead.

## ▶ Next step

1. Web pages in `apps/web` (Next.js, same-origin proxy, ADR-019): signup, login, 2FA step, forgot/reset password, choose company, accept invite, 2FA setup, dashboard shell, plus team, API keys and audit log pages. Plan: `~/.claude/plans/and-then-gve-nme-zany-coral-*.md` (Part B). Set `BETTER_AUTH_URL` to the web origin and check the rewrite forwards `X-Forwarded-For`.
2. Push `feature/m1-tenancy-auth` (force-push after the rebase) and open the M1 PR into `develop`.
3. Add a Redis integration test for workers; check SeaweedFS object-lock support before M2.

## ❓ Open questions

- **Q3:** Staging host: Oracle Cloud Always Free VM, or keep everything local until M3?

## 🚧 Blockers

- None. Manual task for the repo owner: protect `main` and `develop` in GitHub Settings → Branches (require a PR, block force pushes).
- Env note: Node comes from nvm (`source ~/.nvm/nvm.sh && nvm use`); non-interactive shells don't load it automatically.

---

## Milestones

### M0 – Foundations

- [x] Node 26 (nvm) + pnpm 10 installed
- [x] pnpm + Turborepo monorepo scaffold (`apps/`, `packages/`), TS config, ESLint + Prettier
- [x] `packages/config`: env validation with zod, `*_FILE` Docker-secrets support, `.env.example`
- [x] `packages/observability`: pino logger (redaction + trace ids), OpenTelemetry setup, Prometheus metrics helper (rejects unbounded labels)
- [x] `apps/api`: NestJS (Fastify) + `/healthz`, `/readyz`, `/metrics`, request-id propagation, safe request logs, graceful shutdown
- [x] `apps/workers`: BullMQ hello-world worker (job logs with `job_id`, queue metrics, `/metrics` + `/healthz`, SIGTERM drain; verified against real Redis)
- [x] Shared multi-stage Dockerfile (`infra/docker/Dockerfile`, `--build-arg APP=api|workers`; non-root, healthcheck, exec-form CMD; verified healthy + clean SIGTERM)
- [x] `infra/compose/compose.base.yml` + `compose.dev.yml`: postgres, pgbouncer, redis, SeaweedFS object store (replaces MinIO, ADR-008), mailpit (`core` profile) + `apps` profile (api, workers). All healthy; S3 round-trip verified. Start with `docker compose --env-file .env -f ... --profile core up -d`
- [x] Observability profile: prometheus, loki, tempo, alloy, grafana (provisioned datasources + overview dashboard; metrics, logs and traces verified end to end; ADR-014)
- [-] GitHub Actions CI: deferred, local lint/typecheck/test only (ADR-015); revisit before M1
- [x] Cloudflare Tunnel for local webhook testing: opt-in `tunnel` compose profile (quick tunnel) + `docs/runbooks/local-webhooks.md`; verified a public URL reaches the api `/healthz`
- **Done when:** the api and worker run in Docker with logs, metrics and traces visible in Grafana.

### M1 – Tenancy and auth

- [x] `packages/db`: Drizzle setup, migrations, UUIDv7, base columns, `withTenant` helper (`pnpm db:generate`, `pnpm db:migrate`)
- [x] Tables: tenants, tenant_settings, users, memberships, roles, permissions, role_permissions, invitations, api_keys, audit_logs (partitioned monthly, append-only)
- [x] RLS policies + DB roles (`app_rw`, `worker_rw`; the owner is the migrator). 14 integration tests green (`pnpm test:integration`)
- [x] Better Auth (email + password, email verification, password reset, TOTP 2FA) + tenant context via `withTenant` and the global `AuthGuard`; active company on the session (ADR-016)
- [x] RBAC guard: default-deny, `@RequirePermission`, MFA gate for owners/admins (ADR-018)
- [x] API keys: scoped, hashed, shown once, revocable (ADR-017)
- [x] Audit logging for tenant, member and API-key events (append-only)
- [x] Tenant-isolation suites: 19 SQL-level (`packages/db`) + 10 HTTP-level (`apps/api`), run with `pnpm test:integration` (CI deferred, ADR-015)
- [ ] Web pages (`apps/web`): signup, login, choose company, accept invite, 2FA setup, dashboard shell
- **Done when:** the tenant-isolation suite passes.

### M2 – Connector SDK, OAuth, ingestion

- [ ] `packages/connectors/sdk` interface + error classification
- [ ] `packages/crypto` envelope encryption
- [ ] Tables: providers, connections, connection_credentials, webhook_subscriptions, sync_state, sync_runs, raw_events (partitioned), outbox_events
- [ ] OAuth flow (state + PKCE)
- [ ] `apps/ingestion`: HMAC verification, dedupe, MinIO raw store, enqueue
- [ ] Outbox relay
- [ ] Shopify connector: auth + webhooks
- **Done when:** a Shopify dev store connects and its webhooks land in raw_events.

### M3 – Shopify backfill + unified model

- [ ] Unified tables: customers, customer_identities, addresses, products, product_variants, orders, order_line_items, timeline_events
- [ ] Backfill worker (resumable cursor, rate-limit bucket)
- [ ] Normalize worker (stale-skip, upsert, outbox)
- [ ] Customer 360 v1 UI (`apps/web`)
- **Done when:** a 10k-order store backfills and resumes after a kill.

### M4 – Stripe + identity resolution

- [ ] Stripe connector (payments, refunds, billing_subscriptions)
- [ ] Identity resolution + customer_merge_history + unmerge
- [ ] Timeline on Customer 360
- **Done when:** one customer is linked across Shopify and Stripe.

### M5 – Outbound write-back

- [ ] entity_links, field_mappings, mapping_versions, sync_events, dead_letters, sync_conflicts
- [ ] HubSpot connector (contacts, deals), Google Sheets connector
- [ ] Outbound worker: search-before-create, echo detection, retries, DLQ
- [ ] Field mapping UI, sync log UI with retry/replay
- **Done when:** an order produces a HubSpot deal and a Sheet row in under 60 s, with no duplicates on retry.

### M6 – Hardening → MVP

- [ ] Reconciliation job, webhook subscription audit, token refresh
- [ ] Circuit breakers, per-tenant fairness
- [ ] Alerts + SLO dashboards
- [ ] GDPR webhooks + data_requests
- [ ] k6 load tests, chaos tests, OWASP ZAP
- [ ] Backups (WAL-G) + restore drill
- **Done when:** the chaos and load criteria are met and the Shopify app review checklist is passed.

### M7–M9 (post-MVP)

- [ ] M7: Zendesk/Freshdesk, rules engine + recipes, notifications
- [ ] M8: Billing + usage metering, plan limits, admin back office, GDPR UI
- [ ] M9: Analytics, more connectors, public API/webhooks, SSO, AI features

---

## 📝 Session log

| Date       | Branch                       | Summary                                                                                                                                                                                                                                                                                                                                                                                                                  | Next                                          |
| ---------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------- |
| 2026-12-21 | develop                      | Planning finished. Repo bootstrapped: README, CLAUDE.md, docs (PLAN/PROGRESS/DECISIONS), CONTRIBUTING, PR template, `/start` and `/wrap` commands. `main` fast-forwarded as the baseline                                                                                                                                                                                                                                 | Start M0 (see Next step)                      |
| 2026-12-21 | feature/m0-monorepo-scaffold | Monorepo scaffold (pnpm, Turborepo, TS 6, ESLint, Prettier, Vitest); packages config + observability; NestJS api with health, metrics, safe logging and graceful shutdown. 14 tests green. Decisions: Better Auth, Node 26, repo public                                                                                                                                                                                  | Workers + Dockerfile + compose `core` profile |
| 2026-12-21 | feature/m0-monorepo-scaffold | Committed scaffold (`22ed036`). Added `apps/workers`: BullMQ `hello` queue, zod-validated payload, job/queue metrics, health + metrics server, graceful drain. 6 unit tests green; live-checked with Redis in Docker                                                                                                                                                                                                     | Dockerfile + compose `core` profile           |
| 2026-12-21 | feature/m0-monorepo-scaffold | Committed workers (`ce248b6`). Added shared multi-stage Dockerfile + `.dockerignore`; api and workers images build, run non-root, report healthy and stop cleanly. Note: Node 26 has no corepack, so pnpm is installed with npm                                                                                                                                                                                          | Compose `core` profile                        |
| 2026-12-22 | feature/m0-monorepo-scaffold | Compose `core` profile (postgres, pgbouncer, redis, SeaweedFS, mailpit) and `apps` profile; host ports configurable (5432 was taken locally). MinIO has no pullable image, so ADR-008 picks SeaweedFS                                                                                                                                                                                                                    | Observability profile, then CI                |
| 2026-12-22 | feature/m0-monorepo-scaffold | Observability profile: Prometheus, Loki, Tempo, Alloy, Grafana with provisioned datasources and an overview dashboard. Verified targets up, logs in Loki with `trace_id`, trace retrievable in Tempo and through Grafana. OTLP endpoint now set for api/workers in compose                                                                                                                                               | GitHub Actions CI                             |
| 2026-12-22 | feature/m0-monorepo-scaffold | CI deferred (ADR-015). Added opt-in `tunnel` profile (cloudflared quick tunnel) and local-webhooks runbook; verified a public URL reaches the api. M0 complete                                                                                                                                                                                                                                                           | PR into develop, then M1                      |
| 2026-12-22 | feature/m1-tenancy-auth      | M1 steps 1-2: `packages/db` (Drizzle, UUIDv7, migrations), 10 tables, RLS enabled and forced on 5 tenant tables, `app_rw`/`worker_rw` roles without BYPASSRLS, monthly-partitioned append-only audit_logs, seeded roles and permissions. 14 integration tests prove isolation against real Postgres                                                                                                                      | Step 3: tenant middleware                     |
| 2026-12-22 | feature/m1-tenancy-auth      | M1 API complete: Better Auth (verify email, reset, TOTP 2FA), default-deny guard with MFA gate, companies/members/invitations/API keys/audit endpoints, 4 SECURITY DEFINER lookups. 10 HTTP isolation tests (mutation-checked) + 19 SQL tests; verified signup through the real Docker stack and Mailpit. Migrations regenerated (unpushed)                                                                              | Web pages                                     |
| 2026-12-22 | feature/m1-tenancy-auth      | Rebased onto develop. API hardening: CORS (WEB_ORIGIN only), helmet, `trustProxy` narrowed + Better Auth IP from a bridge-set header, auth and `/v1` rate limits, Postgres check in `/readyz` (ADR-020). pgbouncer `auth_query` via `pgbouncer_auth` + allow-listed `get_auth()`; api now uses the pool (ADR-021). Fixed the test helper resetting app_rw's password. 22 unit + 32 integration tests, also via pgbouncer | Web pages (Part B)                            |
