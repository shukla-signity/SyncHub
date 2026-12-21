# SyncHub

**One hub for every tool your online business runs on.**

SyncHub is a multi-tenant SaaS platform for e-commerce businesses. It connects Shopify, Stripe, HubSpot, Google Sheets, Zendesk and similar tools, keeps their data in sync automatically, and shows each customer in one place.

> **Status:** 🚧 Planning complete; foundations (M0) not started yet. See [docs/PROGRESS.md](docs/PROGRESS.md).

---

## The problem

A typical online store uses:

| Tool                | Used for            |
| ------------------- | ------------------- |
| Shopify             | Products and orders |
| Stripe              | Payments            |
| Zendesk / Freshdesk | Customer support    |
| HubSpot             | CRM / customer info |
| Google Sheets       | Manual reports      |

Each tool holds its own copy of the same customer. Staff copy data between them by hand, the copies drift out of sync, and nobody sees a customer's full picture.

## The solution

Each business (a **tenant**) connects its tools once. SyncHub then:

1. **Ingests** data: a historical import plus real-time webhooks.
2. **Normalizes** it into one unified model: Customer, Order, Payment, Ticket, Product.
3. **Resolves identities**, so the same person across tools becomes one **Customer 360**.
4. **Syncs back out**: for example, a Shopify order creates a HubSpot deal and a Google Sheet row.
5. **Automates**: "when X happens, do Y" rules and ready-made e-commerce recipes.

## Key features

- **MVP**
  - Workspaces with roles.
  - OAuth connectors for Shopify, Stripe, HubSpot and Google Sheets.
  - Historical import (backfill) and real-time webhooks.
  - Customer 360.
  - Field mapping.
  - Write-back to HubSpot and Sheets.
  - Sync log with retry.
  - Connection health and alerts.
- **Phase 2**
  - Zendesk connector.
  - Rules engine and recipes.
  - Billing and plan limits.
  - Analytics.
  - GDPR tools.
  - Admin back office.
- **Phase 3**
  - More connectors.
  - Public API and outgoing webhooks.
  - SSO.
  - AI features (ticket summaries, churn risk).

## Architecture

```
External SaaS (Shopify, Stripe, Zendesk, HubSpot, Sheets)
   │ webhooks                                     ▲ API writes
   ▼                                              │
Cloudflare (TLS/WAF/Tunnel) → Ingestion → raw store → Queue
                                                     │
Next.js Web ⇄ Core API (NestJS) ⇄ PostgreSQL (RLS) ⇄ Workers
                      │                               ├─ normalize / identity
                      ▼                               ├─ outbound (write-back)
                    Redis (queues, rate limits)       ├─ rules
                                                      └─ backfill / reconcile
```

The production building blocks:

- Row-Level Security for tenant isolation.
- Idempotent processing.
- A transactional outbox.
- Retries with a dead-letter queue.
- Per-tenant rate limits.
- Structured logs, metrics and traces.

Full design: [docs/PLAN.md](docs/PLAN.md).

## Tech stack (free and open source to start)

| Layer              | Choice                                                                  |
| ------------------ | ----------------------------------------------------------------------- |
| Language           | TypeScript (Node 26 LTS), pnpm + Turborepo monorepo                     |
| Backend / Frontend | NestJS / Next.js + Tailwind + shadcn/ui                                 |
| Database           | PostgreSQL 16 (Drizzle ORM, RLS, pg_partman)                            |
| Queue / cache      | Redis + BullMQ                                                          |
| Object storage     | MinIO (S3-compatible)                                                   |
| Auth               | Better Auth                                                             |
| Infrastructure     | **Docker / Docker Compose everywhere**, Cloudflare Tunnel               |
| Observability      | OpenTelemetry, Prometheus, Grafana, Loki, Tempo, GlitchTip, Uptime Kuma |
| CI/CD              | GitHub Actions + GitHub Container Registry                              |

## Repository layout (target)

```
apps/       web, admin, api, ingestion, workers, scheduler, outbox-relay
packages/   db, domain, connectors, queue, crypto, observability, auth, config
infra/      compose/ (Docker), ansible/ (VM setup), terraform/ (later)
docs/       PLAN.md, PROGRESS.md, DECISIONS.md, runbooks/
```

## Quick start

> The code doesn't exist yet. These commands will work once milestone M0 is done.

**Prerequisites:** Docker + Docker Compose, Node 26 LTS (`nvm use`), pnpm 10.

```bash
git clone https://github.com/shukla-signity/SyncHub.git
cd SyncHub
git checkout develop
cp .env.example .env
docker compose -f infra/compose/compose.base.yml -f infra/compose/compose.dev.yml --profile core up -d
pnpm install
pnpm dev
```

## Branching model

| Branch                       | Purpose                                                                                                          |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `main`                       | Production-ready code. Changes arrive only through release merges from `develop`, or `hotfix/*`. Tagged `vX.Y.Z` |
| `develop`                    | Integration branch. Every feature is merged here first                                                           |
| `feature/<milestone>-<desc>` | New work, branched from `develop`, merged back by PR                                                             |
| `hotfix/<desc>`              | Urgent production fix, branched from `main`, merged into both `main` and `develop`                               |

Details: [CONTRIBUTING.md](CONTRIBUTING.md).

## Roadmap

| Milestone | Scope                                                                         |
| --------- | ----------------------------------------------------------------------------- |
| M0        | Foundations: monorepo, Docker Compose stack, CI, observability                |
| M1        | Tenancy and auth: RLS, RBAC, audit log, API keys                              |
| M2        | Connector SDK, OAuth, webhook ingestion, outbox                               |
| M3        | Shopify backfill + unified model + Customer 360 v1                            |
| M4        | Stripe + identity resolution                                                  |
| M5        | HubSpot + Sheets write-back, mappings, sync log, DLQ                          |
| M6        | Hardening: reconciliation, alerts, SLOs, GDPR, load and chaos tests → **MVP** |
| M7–M9     | Zendesk, rules, billing, admin, analytics, more connectors, public API, AI    |

Live status: [docs/PROGRESS.md](docs/PROGRESS.md).

## Documentation

- [docs/PLAN.md](docs/PLAN.md): full architecture, schema, flows, security and observability plan.
- [docs/PROGRESS.md](docs/PROGRESS.md): what's done, what's next, session log.
- [docs/DECISIONS.md](docs/DECISIONS.md): architecture decision records.
- [CONTRIBUTING.md](CONTRIBUTING.md): branches, commits, PRs, definition of done.
- [CLAUDE.md](CLAUDE.md): working instructions for Claude Code sessions.
