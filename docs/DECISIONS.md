# Architecture Decision Records (ADR log)

A short record of each decision: what we chose and why. New decisions go at the bottom.
Status values: **Accepted**, **Proposed** (still open), **Superseded by ADR-N**.

---

### ADR-001: Multi-tenancy with a shared database, shared schema and Row-Level Security
- **Status:** Accepted (2026-12-21)
- **Decision:** a single PostgreSQL database. Every tenant table has `tenant_id`, and RLS policies apply `current_setting('app.tenant_id')`.
- **Why:** cheap, simple, and scales to thousands of tenants. RLS still protects data when application code has a bug. Large tenants can move to their own database later (`tenants.db_shard`).

### ADR-002: Free and open-source services first
- **Status:** Accepted (2026-12-21)
- **Decision:** self-hosted OSS (Postgres, Redis, MinIO, the Grafana stack, GlitchTip, Uptime Kuma) or permanent free tiers (Cloudflare, GitHub Actions). Code uses only standard interfaces (Postgres, Redis, S3 API, OIDC, OTLP).
- **Why:** zero cost until revenue. Moving to managed services later is a configuration change.
- **Trade-off:** one VM means no high availability. Uptime is best effort until the first paying tenants.

### ADR-003: Docker for all infrastructure
- **Status:** Accepted (2026-12-21)
- **Decision:** Docker Compose for dev, staging and prod (profiles `core`, `observability`, `tools`). The same images are used in every environment. Hardened multi-stage images (non-root, read-only filesystem, healthchecks); the data network is internal.
- **Why:** reproducible environments, a simple deploy story, and a direct path to ECS or Kubernetes later.

### ADR-004: TypeScript monorepo (pnpm + Turborepo), NestJS + Next.js
- **Status:** Accepted (2026-12-21)
- **Decision:** one language across front end, back end and workers.
- **Why:** shared types and zod schemas, and official SDKs for Shopify, Stripe, HubSpot and Google.

### ADR-005: PostgreSQL 16 + Drizzle ORM
- **Status:** Accepted (2026-12-21)
- **Decision:** Drizzle for the typed schema and SQL migrations; RLS policies in SQL migrations; pg_partman for time-partitioned tables.
- **Why:** close to plain SQL, which RLS, partitioning and raw SQL need.

### ADR-006: Redis + BullMQ for queues
- **Status:** Accepted (2026-12-21)
- **Decision:** BullMQ on self-hosted Redis (AOF on). BullMQ Flows handle multi-step jobs. Temporal, SQS or Kafka are considered only at scale.
- **Why:** retries, backoff, delays, rate limits and DLQ patterns are built in, and it is free.

### ADR-007: Reliability patterns are required from day one
- **Status:** Accepted (2026-12-21)
- **Decision:**
  - idempotent upserts `(tenant_id, source, external_id)`,
  - webhook deduplication by provider event ID,
  - a transactional outbox,
  - `entity_links` for write-back and echo detection,
  - stale-event skipping,
  - error classification with a DLQ.
- **Why:** these are expensive to retrofit, and they are what makes the system production-grade.

### ADR-008: Branching model (simplified Git Flow)
- **Status:** Accepted (2026-12-21)
- **Decision:**
  - `main` is production, with tagged releases.
  - `develop` is the integration branch.
  - `feature/m<N>-*` branches come from `develop`; `hotfix/*` branches come from `main`.
  - Commits follow Conventional Commits.
- **Why:** a clear release flow, and `main` is always deployable.

### ADR-009: Auth provider
- **Status:** Proposed (open question Q1 in PROGRESS.md)
- **Options:**
  - **Better Auth**: an OSS library; organizations, 2FA and RBAC plugins; data in our own Postgres; no extra container.
  - **Keycloak**: an OSS server; mature OIDC, SAML and SSO; one more heavy container (about 512 MB+ RAM).
- **Leaning:** Better Auth for the MVP, revisited when enterprise SSO is needed.

### ADR-010: Zendesk deferred, Freshdesk as the free support connector
- **Status:** Accepted (2026-12-21)
- **Decision:** Zendesk moves to P2 (it has only a 14-day trial). Freshdesk's free plan is the first support-tool connector if one is needed earlier.
- **Why:** it keeps development free.
