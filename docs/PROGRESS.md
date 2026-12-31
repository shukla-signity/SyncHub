# SyncHub Progress Tracker

> **Read this first in every session.** Update it at the end of every session (`/wrap`).
> Design details: [PLAN.md](PLAN.md) · Decisions: [DECISIONS.md](DECISIONS.md)

## 📍 Current focus

**M2 – Connector SDK, OAuth, ingestion: done on 2026-12-31** (branch `feature/m2-ingestion`, PR still to open). M1 is done and merged (PR #3, PR #4). All 8 slices are built: 1 SDK · 2 crypto · 3 DB tables + RLS · 4 OAuth flow · 5 Shopify connector · 6 `apps/ingestion` (ADR-033) · 7 outbox relay · 8 Integrations page (ADR-029). A real dev store connected, 9 webhooks registered, and `products/create` and `products/update` landed in `raw_events`. Branch per slice: `feature/m2-<slice>`.

Start the whole stack from the repo root (run `cp .env.example .env` first in a fresh clone): `docker compose --env-file .env -f infra/compose/compose.base.yml -f infra/compose/compose.dev.yml --profile core --profile apps up -d --build`. The web app is on http://localhost:3002, Mailpit on :8025, and the api on :3000. Add `--profile observability` for Grafana on http://localhost:3001. Stop any host `pnpm dev` first, because it also uses 3002. Host ports are set in `.env`; Postgres is on 5442 because 5432 is taken on the dev machine. After the `core` profile is up for the first time, run `pnpm db:migrate` with the `.env` database variables exported (`set -a; . ./.env; set +a`). It sets the role passwords, and the api cannot log in through pgbouncer until then.

Working preference: explain the design, the problem it solves and the alternatives **before** building, slice by slice, with the failure modes and how each one is handled. Wait for the user's go-ahead.

## ▶ Next step

1. Open the PR for `feature/m2-ingestion` into `develop` (needs the user's OK).
2. Then M3: unified tables, backfill, and the normalize worker with the sweep for stuck `raw_events` (ADR-033).
3. Small: fix `apps/workers/scripts/shopify-smoke.mts`, which removes a connected store's `products/create` webhook (see the runbook warning).
4. Small and optional: a disconnect job and button. The same job can act on `app/uninstalled`.

## ❓ Open questions

- **Q3:** Staging host: Oracle Cloud Always Free VM, or keep everything local until M3?
- **Q7 (before M4b):** Which payment reference do Shopify and each gateway both hold? Test with two stores on one account, same order number and amount.
- **Q8 (before M4b):** Does Razorpay settlement recon accept an OAuth token, and does it need `X-Razorpay-Account`?
- **Q9 (before M4b):** Are Razorpay payment and dispute webhooks available for accounts connected by OAuth?
- **Q10 (before M4b):** Which read permissions does a Stripe App need, and how is it tested before publication?
- **Q11 (before M4a):** What gateway names do real stores show for COD?

## 🚧 Blockers

- None. Manual task for the repo owner: protect `main` and `develop` in GitHub Settings → Branches (require a PR, block force pushes).
- Early tasks for the repo owner, because approval may take time: ask Razorpay support about Technology Partner registration, and create a Stripe account for the Stripe App.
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
- [x] Web pages (`apps/web`): signup, login, 2FA, password reset, onboarding, choose company, accept invite, 2FA setup, dashboard shell, team, API keys, audit log (same-origin proxy, ADR-019)
- [x] Web app in Docker (`web` target, compose `apps` profile on :3002) + client-IP fix for the rate limits (ADR-022)
- **Done when:** the tenant-isolation suite passes. ✅ 2026-12-24: 32 integration tests green, cross-company switch through the web proxy gets 403, 38-check browser journey passes against Docker.

### M2 – Connector SDK, OAuth, ingestion

- [x] `packages/connectors/sdk` interface + error classification (`@synchub/connector-sdk`: Connector contract, ConnectorError, HTTP/network classifier, Retry-After parsing, full-jitter backoff + retry decision, secret redaction, fake connector; 105 unit tests; ADR-023)
- [x] `packages/crypto` envelope encryption (`@synchub/crypto`: AES-256-GCM, a DEK per secret, versioned master keys, AAD binding, `rewrap`; 50 unit tests; ADR-025)
- [x] Tables + RLS: providers, connections, connection_credentials, webhook_subscriptions, sync_state, sync_runs, webhook_receipts, raw_events (partitioned), outbox_events; roles `ingestion_rw` and `relay_rw`; 41 db integration tests (ADR-026)
- [x] OAuth flow (one-time state in Postgres + PKCE; start and callback endpoints, encrypted token storage, `connection.activated` event; 31 api integration tests; ADR-027)
- [x] `apps/ingestion`: signature check, dedupe, raw payloads in S3 with a write-only key, outbox row; 19 unit and 9 integration tests, outages checked in Docker (ADR-033)
- [x] Outbox relay (`apps/outbox-relay`, `packages/queue`), first worker job (`connection.activated`: token refresh under a row lock, webhook setup behind `INGESTION_PUBLIC_URL`) and setup sweep (ADR-032)
- [x] Shopify connector: auth + webhooks (`@synchub/connector-shopify`: GraphQL 2026-10, expiring tokens, register/verify/parse; mocked tests, then checked against a real dev store on 2026-12-31; ADR-028)
- **Done when:** a Shopify dev store connects and its webhooks land in raw_events. ✅ 2026-12-31

### M3 – Shopify backfill + unified model

- [ ] Unified tables: customers, customer_identities, addresses, products, product_variants, orders, order_line_items, timeline_events
- [ ] Backfill worker (resumable cursor, rate-limit bucket)
- [ ] Normalize worker (stale-skip, upsert, outbox) + sweep for `raw_events` stuck in `received`, including those stored during M2 (ADR-033)
- [ ] Customer 360 v1 UI (`apps/web`)
- **Done when:** a 10k-order store backfills and resumes after a kill.

### M4 – Payment gateways + identity resolution

Payment gateway design: [spec](superpowers/specs/2026-12-30-payment-gateways-design.md), ADR-031.

- [ ] Gateway tests with test accounts (can run before M3; must pass before M4b)
- [ ] M4a: gateway detection, COD and method labels, Shopify Payments fees
- [ ] M4b: Razorpay connector (payments, refunds)
- [ ] M4b: Stripe connector (payments, refunds, billing_subscriptions)
- [ ] M4c: payouts, disputes, payment matching and screens
- [ ] Identity resolution + customer_merge_history + unmerge
- [ ] Timeline on Customer 360
- **Done when:** one customer is linked across Shopify and Stripe, and two stores sharing one gateway account with the same order numbers get no wrong matches.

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
- [ ] Shopify app: select **public** distribution (permanent choice, one-time fee) and submit for review (ADR-030)
- **Done when:** the chaos and load criteria are met and the Shopify app review checklist is passed.

### M7–M9 (post-MVP)

- [ ] M7: Zendesk/Freshdesk, rules engine + recipes, notifications
- [ ] M8: Billing + usage metering, plan limits, admin back office, GDPR UI
- [ ] M9: Analytics, more connectors, public API/webhooks, SSO, AI features

---

## 📝 Session log

| Date       | Branch                       | Summary                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Next                                          |
| ---------- | ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| 2026-12-21 | develop                      | Planning finished. Repo bootstrapped: README, CLAUDE.md, docs (PLAN/PROGRESS/DECISIONS), CONTRIBUTING, PR template, `/start` and `/wrap` commands. `main` fast-forwarded as the baseline                                                                                                                                                                                                                                                                                                            | Start M0 (see Next step)                      |
| 2026-12-21 | feature/m0-monorepo-scaffold | Monorepo scaffold (pnpm, Turborepo, TS 6, ESLint, Prettier, Vitest); packages config + observability; NestJS api with health, metrics, safe logging and graceful shutdown. 14 tests green. Decisions: Better Auth, Node 26, repo public                                                                                                                                                                                                                                                             | Workers + Dockerfile + compose `core` profile |
| 2026-12-21 | feature/m0-monorepo-scaffold | Committed scaffold (`22ed036`). Added `apps/workers`: BullMQ `hello` queue, zod-validated payload, job/queue metrics, health + metrics server, graceful drain. 6 unit tests green; live-checked with Redis in Docker                                                                                                                                                                                                                                                                                | Dockerfile + compose `core` profile           |
| 2026-12-21 | feature/m0-monorepo-scaffold | Committed workers (`ce248b6`). Added shared multi-stage Dockerfile + `.dockerignore`; api and workers images build, run non-root, report healthy and stop cleanly. Note: Node 26 has no corepack, so pnpm is installed with npm                                                                                                                                                                                                                                                                     | Compose `core` profile                        |
| 2026-12-22 | feature/m0-monorepo-scaffold | Compose `core` profile (postgres, pgbouncer, redis, SeaweedFS, mailpit) and `apps` profile; host ports configurable (5432 was taken locally). MinIO has no pullable image, so ADR-008 picks SeaweedFS                                                                                                                                                                                                                                                                                               | Observability profile, then CI                |
| 2026-12-22 | feature/m0-monorepo-scaffold | Observability profile: Prometheus, Loki, Tempo, Alloy, Grafana with provisioned datasources and an overview dashboard. Verified targets up, logs in Loki with `trace_id`, trace retrievable in Tempo and through Grafana. OTLP endpoint now set for api/workers in compose                                                                                                                                                                                                                          | GitHub Actions CI                             |
| 2026-12-22 | feature/m0-monorepo-scaffold | CI deferred (ADR-015). Added opt-in `tunnel` profile (cloudflared quick tunnel) and local-webhooks runbook; verified a public URL reaches the api. M0 complete                                                                                                                                                                                                                                                                                                                                      | PR into develop, then M1                      |
| 2026-12-22 | feature/m1-tenancy-auth      | M1 steps 1-2: `packages/db` (Drizzle, UUIDv7, migrations), 10 tables, RLS enabled and forced on 5 tenant tables, `app_rw`/`worker_rw` roles without BYPASSRLS, monthly-partitioned append-only audit_logs, seeded roles and permissions. 14 integration tests prove isolation against real Postgres                                                                                                                                                                                                 | Step 3: tenant middleware                     |
| 2026-12-22 | feature/m1-tenancy-auth      | M1 API complete: Better Auth (verify email, reset, TOTP 2FA), default-deny guard with MFA gate, companies/members/invitations/API keys/audit endpoints, 4 SECURITY DEFINER lookups. 10 HTTP isolation tests (mutation-checked) + 19 SQL tests; verified signup through the real Docker stack and Mailpit. Migrations regenerated (unpushed)                                                                                                                                                         | Web pages                                     |
| 2026-12-22 | feature/m1-tenancy-auth      | Rebased onto develop. API hardening: CORS (WEB_ORIGIN only), helmet, `trustProxy` narrowed + Better Auth IP from a bridge-set header, auth and `/v1` rate limits, Postgres check in `/readyz` (ADR-020). pgbouncer `auth_query` via `pgbouncer_auth` + allow-listed `get_auth()`; api now uses the pool (ADR-021). Fixed the test helper resetting app_rw's password. 22 unit + 32 integration tests, also via pgbouncer                                                                            | Web pages (Part B)                            |
| 2026-12-24 | feature/m1-web-auth-pages    | Slices 6–7: web Docker image (standalone, non-root, app network only) + compose service. The Docker test found a rate-limit bypass: Next passes a client-sent X-Forwarded-For through, so a preload now rebuilds it from the TCP peer or `CLIENT_IP_HEADER` (ADR-022, ADR-020 corrected). Verified: 105 web unit tests, 32 integration tests, isolation via proxy, `/readyz` 503 and recovery with Postgres down, pool use, 38-check browser journey. **M1 done**                                   | Push + PR, then M2 (connector SDK)            |
| 2026-12-28 | feature/m2-connector-sdk     | M2 planned (8 slices, incl. an Integrations page). Slice 1 built: `packages/connectors/sdk` with the Connector contract, ConnectorError (redacted at construction), status/network classifier (unknown means retryable, capped), Retry-After parser (seconds, decimals, HTTP-date, clamp 15 min), full-jitter backoff (500 ms base, 60 s cap, 8 attempts, 16 for 429), fake connector with HMAC webhooks. 105 tests; lint/typecheck clean                                                           | Slice 2: `packages/crypto`                    |
| 2026-12-28 | feature/m2-crypto            | Recorded the webhook failure design (ADR-024). Slice 2 built: `packages/crypto` envelope encryption with AAD per row, versioned keyring from `ENCRYPTION_KEYS(_FILE)`, `rewrap` for rotation; `.env.example` has a dev-only key. 50 tests; lint/typecheck clean                                                                                                                                                                                                                                     | Slice 3: DB tables + RLS                      |
| 2026-12-28 | feature/m2-db-tables         | Slice 3 built: 9 tables, partitioned `raw_events`, RLS, narrow ingestion and relay roles, one live owner per shop (ADR-026). 41 db + 13 api integration tests green; upgrade checked on a copy of the dev database                                                                                                                                                                                                                                                                                  | Slice 4: OAuth flow                           |
| 2026-12-28 | feature/m2-oauth             | Slice 4 built: OAuth connect flow, proven with the fake connector (ADR-027). OAuth query parameters are now redacted in traces. 42 db + 44 api integration tests green, direct and through pgbouncer; upgrade checked on a copy of the dev database                                                                                                                                                                                                                                                 | Slice 5: Shopify connector                    |
| 2026-12-29 | feature/m2-shopify-connector | Slice 5 built: Shopify connector, api registration and config, setup runbook, smoke script; `tokenAad` moved to `packages/crypto`. Closed Q4 (no account yet, runbook added) and Q6 (8 retries over 4 h). Lint, typecheck, unit and 88 integration tests green. Not yet tried against a real store                                                                                                                                                                                                  | Real-store check, then slice 7                |
| 2026-12-30 | feature/m2-integrations-page | Slice 8 built early (ADR-029): `GET /v1/connections`, Integrations page, nav and dashboard link. Lint, typecheck, 121 web and 50 api integration tests green; 9-check browser journey against Docker with Shopify blocked. Real store not yet tried                                                                                                                                                                                                                                                 | Real-store check, then slice 7                |
| 2026-12-30 | feature/m2-integrations-page | Docs only: explained the shared provider app and per-store tokens (`oauth-multi-tenancy.md`, ADR-030)                                                                                                                                                                                                                                                                                                                                                                                               | Real-store check, then slice 7                |
| 2026-12-30 | feature/m2-integrations-page | Docs only: designed payment gateways per store, including two stores sharing one account (ADR-031, spec, PLAN §4.5 and M4)                                                                                                                                                                                                                                                                                                                                                                          | Real-store check, then slice 7                |
| 2026-12-31 | feature/m2-outbox-relay      | Slice 7 built (ADR-032): `apps/outbox-relay`, `packages/queue`, the `connection.activated` worker with token refresh under a row lock, and a setup sweep. Webhook registration stays off until slice 6. Not tried against a real store                                                                                                                                                                                                                                                              | Real-store check, then slice 6                |
| 2026-12-31 | feature/m2-ingestion         | Slice 6 built (ADR-033): `apps/ingestion`, write-only storage key, role timeouts, tunnel now points at ingestion. Unit and 125 integration tests green, direct and through pgbouncer; signed webhooks sent to the Docker stack with the object store stopped, Postgres frozen and Redis stopped. SeaweedFS object lock works. Real store not yet tried                                                                                                                                              | Real-store check, then M3                     |
| 2026-12-31 | feature/m2-ingestion         | Real-store check passed, **M2 done**: after protected customer data access, 9 webhooks registered and 2 product events stored (payload in storage, outbox published). No token, OAuth code, signature, client secret or payload field found in container logs, Loki or Tempo. Smoke script not run: it would remove the live `products/create` webhook. Fixed: Integrations showed the first-added date after a reconnect (`connections.connected_at`, migration 0010); 125 integration tests green | PR, then M3                                   |
