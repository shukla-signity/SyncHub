# CLAUDE.md: SyncHub working guide

SyncHub is a multi-tenant SaaS that syncs e-commerce tools (Shopify, Stripe, HubSpot, Google Sheets, Zendesk) into one unified model (Customer 360) and writes data back out. It is TypeScript-first and runs everything in Docker, on free and open-source services.

## Start of every session

1. Read `docs/PROGRESS.md`. It holds the current focus, next step and open questions. **Start from there.**
2. Check `git status` and the current branch. Work never happens directly on `main` or `develop`.
3. Read only the relevant section of `docs/PLAN.md` (it is large; grep for the section you need, such as `## 4.` for the schema).
4. `docs/DECISIONS.md` records decisions already made. Don't re-debate them unless the user asks.

Shortcut: the user can run `/start` (opens a session) and `/wrap` (closes one).

## End of every session (or after each finished task)

- Update `docs/PROGRESS.md`: tick checkboxes, update "Current focus" and "Next step", and add a dated line to the session log.
- Record any new decision in `docs/DECISIONS.md`.
- Commit on the feature branch with a Conventional Commit message.

## Branch workflow

- `main`: production only. It changes by release merge from `develop` or `hotfix/*`, tagged `vX.Y.Z`.
- `develop`: the integration branch.
- New work: `git checkout develop && git pull && git checkout -b feature/m<N>-<short-desc>`. Open a PR into `develop`.
- Hotfix: branch `hotfix/<desc>` from `main`, merge into `main` **and** `develop`.
- Never force-push `main` or `develop`. Commit or push only when the user asks or approves.

## Non-negotiable engineering rules

- **Tenant isolation**: every tenant table has `tenant_id` + RLS. Tenant context comes only from the verified auth (session or API key), never from the request body. Queries run with `SET LOCAL app.tenant_id`.
- **Idempotency**: upserts are keyed `(tenant_id, source, external_id)`; webhooks are deduplicated by provider event ID; outbound writes go through `entity_links`.
- **Ordering**: skip stale events (compare `source_updated_at`/version).
- **Transactional outbox**: domain events are written in the same DB transaction as the data change.
- **Errors**: classify as retryable, rate_limited, auth or permanent. Retry with backoff and jitter; permanent errors go to the DLQ.
- **Secrets**: never committed. Use `.env.example` for keys and Docker secrets/SOPS for values. OAuth tokens are envelope-encrypted.
- **Money** in minor units + ISO currency; **time** in UTC.
- **Observability**: structured pino JSON logs with `tenant_id, connection_id, job_id, trace_id`; PII and tokens redacted. Never use `tenant_id` as a Prometheus label.
- **Validation**: a zod schema on every external input.
- **Free-first**: prefer self-hosted OSS in Docker or permanent free tiers; ask before adding any paid service.

## Stack

pnpm + Turborepo · NestJS (api, workers) · Next.js (web) · PostgreSQL 16 + Drizzle · Redis + BullMQ · MinIO · Docker Compose · OpenTelemetry, Prometheus, Grafana, Loki, Tempo · GitHub Actions.

## Layout (target)

- `apps/`: web, admin, api, ingestion, workers, scheduler, outbox-relay
- `packages/`: db (schema, migrations, RLS), domain (types, zod, events), connectors (sdk + one folder per provider), queue, crypto, observability, auth, config
- `infra/compose/`: Docker Compose files; `infra/ansible/`: VM setup
- `docs/`: PLAN, PROGRESS, DECISIONS, runbooks

## Commands

Node comes from nvm: run `source ~/.nvm/nvm.sh && nvm use` first (reads `.nvmrc` = 26).

- `docker compose -f infra/compose/compose.base.yml -f infra/compose/compose.dev.yml --profile core up -d`: start Postgres, Redis, MinIO and Mailpit (coming later in M0)
- `pnpm install` · `pnpm build` · `pnpm dev` · `pnpm lint` · `pnpm typecheck` · `pnpm test` · `pnpm format`
- Coming in M1: `pnpm db:migrate` · `pnpm db:generate` · `pnpm test:integration`

## Definition of done

The work has tests (unit, plus integration where there is DB or queue logic); the tenant-isolation check passes; logs and metrics are added for new flows; lint and typecheck are clean; PROGRESS.md is updated.

## Using tokens well

- Grep or read targeted parts of PLAN.md rather than the whole file.
- Keep to one milestone per branch. Finish a task, `/wrap`, and keep sessions short.
- Use the Explore agent for wide codebase searches; read files directly when the location is known.
