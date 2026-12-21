# SyncHub Progress Tracker

> **Read this first in every session.** Update it at the end of every session (`/wrap`).
> Design details: [PLAN.md](PLAN.md) · Decisions: [DECISIONS.md](DECISIONS.md)

## 📍 Current focus
**M0 – Foundations** (not started)

## ▶ Next step
1. Install Node 22 LTS and pnpm on the dev machine (Docker is already installed).
2. Decide on the auth library (open question Q1).
3. `git checkout develop && git pull && git checkout -b feature/m0-monorepo-scaffold`
4. Scaffold the pnpm + Turborepo monorepo with `apps/api` (NestJS hello world) and `packages/config` + `packages/observability`.

## ❓ Open questions
- **Q1:** Auth: **Better Auth** (a library inside our app, data in our Postgres) or **Keycloak** (separate container, OIDC/SSO built in)? Leaning towards Better Auth for simplicity.
- **Q2:** Repository visibility: public (free CodeQL, unlimited Actions minutes) or private?
- **Q3:** Staging host: Oracle Cloud Always Free VM, or keep everything local until M3?

## 🚧 Blockers
- None. Manual task for the repo owner: protect `main` and `develop` in GitHub Settings → Branches (require a PR, block force pushes).

---

## Milestones

### M0 – Foundations
- [ ] Node 22 + pnpm installed
- [ ] pnpm + Turborepo monorepo scaffold (`apps/`, `packages/`), TS config, ESLint + Prettier
- [ ] `packages/config`: env validation with zod, `.env.example`
- [ ] `packages/observability`: pino logger (redaction), OpenTelemetry setup, Prometheus metrics helper
- [ ] `apps/api`: NestJS hello world + `/healthz` and `/readyz`
- [ ] `apps/workers`: BullMQ hello-world worker
- [ ] Shared multi-stage Dockerfile (non-root, healthcheck)
- [ ] `infra/compose/compose.base.yml` + `compose.dev.yml`: postgres, pgbouncer, redis, minio, mailpit (`core` profile)
- [ ] Observability profile: prometheus, grafana, loki, alloy, tempo (+ provisioned dashboards)
- [ ] GitHub Actions CI: lint, typecheck, unit tests, Docker build, gitleaks, Trivy, Semgrep
- [ ] Cloudflare Tunnel for local webhook testing (documented)
- **Done when:** the api and worker run in Docker with logs, metrics and traces visible in Grafana.

### M1 – Tenancy and auth
- [ ] `packages/db`: Drizzle setup, migrations, UUIDv7, base columns
- [ ] Tables: tenants, tenant_settings, users, memberships, roles, permissions, role_permissions, invitations, api_keys, audit_logs (partitioned)
- [ ] RLS policies + DB roles (`app_rw`, `worker_rw`, `migrator`)
- [ ] Auth integration (per Q1) + tenant-context middleware (`SET LOCAL app.tenant_id`)
- [ ] RBAC guard + permissions
- [ ] API keys (hashed, scoped)
- [ ] Audit logging
- [ ] Tenant-isolation test suite in CI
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
| Date | Branch | Summary | Next |
|---|---|---|---|
| 2026-12-21 | develop | Planning finished. Repo bootstrapped: README, CLAUDE.md, docs (PLAN/PROGRESS/DECISIONS), CONTRIBUTING, PR template, `/start` and `/wrap` commands. `main` fast-forwarded as the baseline | Start M0 (see Next step) |
