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

### ADR-009: Auth provider is Better Auth

- **Status:** Accepted (2026-12-21)
- **Decision:** Better Auth (an OSS library): organizations, 2FA and RBAC plugins, data in our own Postgres, no extra container.
- **Why:** simplest free option for the MVP. Keycloak will be reconsidered only if enterprise SAML/SSO outgrows Better Auth.

### ADR-010: Zendesk deferred, Freshdesk as the free support connector

- **Status:** Accepted (2026-12-21)
- **Decision:** Zendesk moves to P2 (it has only a 14-day trial). Freshdesk's free plan is the first support-tool connector if one is needed earlier.
- **Why:** it keeps development free.

### ADR-011: Node 26 LTS runtime, TypeScript 6.0, CommonJS output

- **Status:** Accepted (2026-12-21)
- **Decision:**
  - Node 26 (the current LTS; pinned in `.nvmrc` and `engines`).
  - TypeScript pinned to `~6.0`, because typescript-eslint supports only versions below 6.1. TypeScript 7 will be adopted when the ecosystem supports it.
  - `module`/`moduleResolution` set to `NodeNext`, with packages compiled to CommonJS. NestJS works most smoothly with CommonJS.
  - The API is built with SWC through the Nest CLI, and Vitest uses `unplugin-swc` so decorator metadata works.
- **Why:** Node 22 reaches end of life in April 2027. Node 26 has no corepack, so pnpm is installed with `npm i -g pnpm`.

### ADR-012: Public repository

- **Status:** Accepted (2026-12-21)
- **Decision:** the GitHub repo is public.
- **Why:** free CodeQL and unlimited Actions minutes. Consequence: never commit secrets; gitleaks will run in CI.

### ADR-013: Request logging hygiene

- **Status:** Accepted (2026-12-21)
- **Decision:**
  - Request logs contain only id, method, path (no query string), status and duration.
  - Headers are never logged.
  - `/healthz`, `/readyz` and `/metrics` are not logged.
  - `x-request-id` is propagated (at most 128 characters).
- **Why:** OAuth callbacks carry `?code=` and webhooks carry signatures, and probe traffic is noise.

### ADR-008: SeaweedFS replaces MinIO for object storage

- **Status:** Accepted (2026-12-22)
- **Decision:** local and self-hosted object storage uses SeaweedFS (Apache 2.0, S3 API). Code uses only the standard S3 API, so R2, B2 or S3 remain drop-in options in staging and prod.
- **Why:** MinIO's community edition no longer publishes Docker images (Docker Hub and Quay refuse pulls), so we could not run it or receive fixes. SeaweedFS has a maintained image.
- **Object lock:** works (tested on 4.59, 2026-12-31). In a bucket created with object lock, deleting a COMPLIANCE-locked version was refused even for the admin key. It must be turned on when the bucket is created, so the audit-log archive needs its own bucket.

### ADR-014: Grafana Alloy as the single observability collector

- **Status:** Accepted (2026-12-22)
- **Decision:**
  - One Alloy container tails Docker container logs into Loki and receives OTLP traces for Tempo. Prometheus scrapes `/metrics` directly.
  - Apps only know the standard OTLP endpoint (`OTEL_EXPORTER_OTLP_ENDPOINT`).
  - Only `service` and `level` become Loki labels; `trace_id`, `job_id` and similar stay in the log body.
  - Grafana is fully provisioned (datasources, dashboard) and published on localhost only.
- **Why:** Promtail is deprecated and cannot take OTLP. One agent replaces two, and a move to Grafana Cloud is a config change.
- **Consequence:** Alloy mounts the Docker socket read-only. That is fine for dev; staging should use file-based log collection.

### ADR-015: No CI pipeline for now; local checks only

- **Status:** Accepted (2026-12-22)
- **Decision:**
  - We do not build GitHub Actions CI. Quality is checked locally with `pnpm lint`, `pnpm typecheck` and `pnpm test` before every commit.
  - Docker build, gitleaks, Trivy and Semgrep are deferred.
- **Why:** the project is small and the owner prefers to rely on unit tests, types and lint for now.
- **Revisit:** before M1 (tenant isolation tests and auth), and before any production deploy. Until then, never commit secrets: the repo is public.

### ADR-016: Better Auth for identity only; companies, roles and RLS stay ours

- **Status:** Accepted (2026-12-22). Refines ADR-009.
- **Decision:**
  - Better Auth handles passwords, sessions, email verification, password reset and TOTP 2FA, with its tables mapped onto our Postgres (`users`, `sessions`, `accounts`, `verifications`, `two_factors`).
  - Its organization plugin is **not** used. Companies are our `tenants` and `memberships` tables with our roles and RLS.
  - The active company is stored on the session (`sessions.active_tenant_id`). The guard re-checks the membership on every request.
  - Lookups that must run before a tenant is known (a user's companies, an invitation by token, an API key by prefix) use four narrow `SECURITY DEFINER` functions owned by `auth_lookup`, a NOLOGIN role that can bypass RLS. Creating that role needs a superuser migrator.
- **Why:** the organization plugin would put tenant data outside our RLS model. Keeping it ours means one isolation mechanism, proven by one test suite.

### ADR-017: API keys use SHA-256, scoped, and human-only actions stay closed to them

- **Status:** Accepted (2026-12-22). Refines PLAN section 4.1 (which said argon2).
- **Decision:**
  - Key format `sh_<12 hex prefix>_<192-bit secret>`. Only a SHA-256 hash is stored; the key is shown once.
  - Keys may carry only `data:read`, `data:write`, `connections:read`, `connections:write`. They can never manage members, keys, settings or the audit log.
  - Keys work only on routes that declare a permission, and are checked for revocation and expiry on every request.
- **Why:** a slow password hash protects low-entropy secrets. A 192-bit random secret does not need one, and argon2 on every machine-to-machine request would cost CPU and invite denial of service.

### ADR-018: Email verification and 2FA for owners and admins are enforced in the guard

- **Status:** Accepted (2026-12-22)
- **Decision:**
  - Login is refused until the email is verified.
  - Owners and admins get `403 mfa_required` on every company route until two-factor is enabled. Creating a company and enabling 2FA stay reachable.
  - Every route must declare `@Public`, `@Authenticated` or `@RequirePermission`; undeclared routes are denied, and a test lists any that lack one.
- **Why:** PLAN section 7 requires MFA for privileged roles. A guard rule cannot be forgotten route by route.

### ADR-019: The web app reaches the api through a same-origin proxy

- **Status:** Accepted (2026-12-22). Built with `apps/web`.
- **Decision:**
  - Next.js rewrites `/api/*` and `/v1/*` to the api. The browser only ever talks to the web origin.
  - `BETTER_AUTH_URL` becomes the web origin, so email links and cookies match what the browser sees.
  - The api still allows CORS for `WEB_ORIGIN` only, with credentials, as defence in depth.
- **Why:** first-party cookies (`SameSite=Lax`) with no cross-site cookie or CORS edge cases, and the api does not need to be public.

### ADR-020: Rate limits per client IP, with the IP resolved by Fastify only

- **Status:** Accepted (2026-12-22)
- **Decision:**
  - Fastify `trustProxy` is a list (`TRUST_PROXY`, default loopback + private ranges), not `true`. A direct caller cannot pick its IP with `X-Forwarded-For`.
  - Better Auth reads the client IP only from `x-synchub-client-ip`, which the bridge always overwrites with `req.ip`.
  - Better Auth limits auth routes (5/min for sign-in, sign-up and 2FA; 3 per 15 min for reset and verification emails). `@fastify/rate-limit` limits `/v1/*` per IP (`API_RATE_LIMIT_PER_MIN`, default 300). Health and metrics are never limited.
  - Both use in-memory stores for now. **Move them to Redis before running more than one api instance (M6).**
- **Why:** password and TOTP guessing must be bounded from day one. Memory stores are enough for a single instance and add no dependency.
- **Note:** in dev, host traffic through Docker's published port arrives from a private address and is trusted. In production, narrow `TRUST_PROXY` to the real proxy addresses.
- **Correction (2026-12-24), see ADR-022:** this assumed the web proxy forwards a trustworthy `X-Forwarded-For`. It did not: Next passes a client-sent value through unchanged, so the limits could be bypassed through the web origin. The api-side rules above still hold. The web server now rebuilds the header itself.

### ADR-021: pgbouncer authenticates app roles with auth_query

- **Status:** Accepted (2026-12-22)
- **Decision:**
  - pgbouncer logs in as `pgbouncer_auth` and calls `pgbouncer.get_auth()`, a `SECURITY DEFINER` function that returns the SCRAM verifier for an allow-list of roles (`app_rw`, `worker_rw`) and never for a superuser.
  - The api connects through pgbouncer in transaction mode. Migrations stay on direct Postgres.
  - The function reads `pg_shadow`, so the migrator must be a superuser (as for ADR-016).
- **Why:** no copies of app passwords in pgbouncer's userlist, password rotation needs no pgbouncer change, and the superuser cannot be reached through the pool.

### ADR-022: The web app runs as a Next standalone image, and its first hop rebuilds X-Forwarded-For

- **Status:** Accepted (2026-12-24). Built in slice 6 of the M1 web work.
- **Decision:**
  - The shared Dockerfile gets a `web` target: Next `output: 'standalone'`, run as `node`, with `HOSTNAME=0.0.0.0` (Docker sets it to the container id) and a `/healthz` healthcheck. `runtime` (api, workers) stays the default target.
  - `API_INTERNAL_URL` is a build arg, because `next build` writes the rewrites into the image. Changing it needs a rebuild.
  - The `web` container joins only the `app` network, so it cannot reach the datastores. In compose it waits for the api to start, not to be healthy: pages render without the api, and api calls fail visibly.
  - A Node preload (`apps/web/src/forwarded/preload.mts`, loaded with `--import` in Docker, `pnpm dev` and `pnpm start`) runs before Next on every request. It drops every client-sent proxy header (`x-forwarded-*`, `x-real-ip`, `forwarded`) and sets `x-forwarded-for` to the TCP peer, or to `CLIENT_IP_HEADER` when set.
  - In production behind Cloudflare Tunnel, `CLIENT_IP_HEADER=cf-connecting-ip`. That header is trusted only because the tunnel is the only way in, so web must never be published directly there.
- **Why:** Next's rewrite proxy sets `x-forwarded-for` only when it is missing (`??=` in `next/dist/server/base-server.js`). A client could send a new fake IP on every request and bypass the 5/min sign-in and 2FA limits. Found by the slice 6 Docker test: 12 spoofed attempts were never limited; after the fix the 6th gets 429. Rule: **the first hop we own decides the client IP**.
- **Alternatives:** a Caddy edge proxy (an extra service, and production would still need its own fix), or Next middleware (it cannot see the TCP peer).
- **Known limits:**
  - Next exits on SIGTERM without draining in-flight requests. This is acceptable for short web requests, because the api holds the state.
  - In dev, every browser arrives from the Docker gateway IP, so they share one rate-limit bucket.
  - The preload patches `http.createServer`. A Next upgrade that creates its server differently would bypass it, and `preload.test.ts` would not notice. Re-run the spoofing check after Next upgrades.

### ADR-023: Connector SDK classifies errors and decides retries; BullMQ does the waiting

- **Status:** Accepted (2026-12-28). Built in M2 slice 1 (`packages/connectors/sdk`, `@synchub/connector-sdk`).
- **Decision:**
  - Every connector failure becomes one `ConnectorError` with `kind`: `retryable | rate_limited | auth | permanent`. Workers branch on the kind, never on the provider.
  - Status mapping: 401/403 → auth; 429 → rate_limited; 408, 425 and 5xx → retryable; other 4xx → permanent. Network codes (`ECONNRESET`, `ETIMEDOUT`, `ENOTFOUND`, undici `UND_ERR_*`, including inside a `fetch failed` cause) and Abort/Timeout errors → retryable.
  - **Unknown error shapes are `retryable`**, but the attempt cap stops them, so they end in the DLQ, not in a loop. Connectors may override (e.g. 409) in their own `classifyError`.
  - `decideRetry()` is pure: auth and permanent never retry; retryable stops at 8 attempts, rate_limited at 16. A provider `Retry-After` (seconds, decimals, or HTTP-date; clamped at 15 min; garbage ignored) beats computed backoff. Otherwise **full jitter**: `random(0, min(60 s, 500 ms · 2^(n-1)))`.
  - The SDK has no retry loop. The worker turns the decision into BullMQ's delay/fail, so a waiting job never blocks a worker.
  - `ConnectorError` redacts its message at construction and replaces `cause` with a redacted `{name, message, code}` summary. The raw cause object is dropped, because HTTP client errors carry request headers.
  - A fake connector (`@synchub/connector-sdk/testing`) with HMAC-signed webhooks and scripted failures, for the OAuth, ingestion and worker tests in later slices.
- **Why:** one place to get failure handling right; jitter avoids synchronised retries across tenants after a provider outage; redacting at construction means no later log call can leak a token.
- **Alternatives:** per-connector error types (every worker must know every provider); `p-retry`/`axios-retry` (in-process retry loops hold a worker, and BullMQ already retries); plain exponential backoff (thundering herd); equal or decorrelated jitter (fine too, full jitter is simplest).
- **Known limits:** redaction is pattern-based. A secret format we have not listed (a new provider) passes through, so add its pattern with the connector. 'code'/'state' are only redacted as URL query parameters.

### ADR-024: Webhook ingestion answers 200 only after the event is durably stored; Redis stays out of the request path

- **Status:** Accepted (2026-12-28), partly changed by ADR-033: the shop is looked up before the S3 write, nothing is deleted, and the limit is 10 MB. Designed after the user asked what happens when SeaweedFS, Postgres or Redis is down. Built in M2 slices 3, 6 and 7.
- **Decision:**
  - A webhook is a notification and the provider keeps the data, so **200 only after the event is safely stored, 5xx otherwise** and the provider retries. Outages longer than the provider's retry window are covered by catch-up reconciliation and the webhook subscription audit (M6).
  - Request order: size check (1 MB → 413) → HMAC (401; needs no DB/S3) → S3 PUT under a deterministic key `raw/{provider}/{account_ref}/{yyyy}/{mm}/{provider_event_id}.json` (date from the provider's event timestamp, so retries overwrite the same object) → **one DB transaction**: find connection, insert `webhook_receipts`, insert `raw_events`, insert `outbox_events` → 200. Any dependency failure → 503.
  - **Ingestion never talks to Redis.** The outbox relay publishes to BullMQ, so a Redis outage only grows the outbox backlog. Consequence: slice 7 (relay) is built before slice 6 (ingestion).
  - **Dedupe in a non-partitioned `webhook_receipts`** table, PRIMARY KEY `(provider, account_ref, provider_event_id)`, pruned after 30 days. A unique key on the monthly-partitioned `raw_events` must include the partition column, so a retry across a month boundary would slip through.
  - Time budget under the provider timeout (Shopify ~5 s, to verify): total 3 s, S3 put 1.5 s, DB pool acquire 0.5 s, statement 1 s; exceeded → fast 503.
  - Liveness checks only the process; readiness reports DB/S3. Dependency outages must not cause restart loops.
  - Unknown or disconnected shop → 200 and ignored (best-effort delete of the S3 object). Orphan S3 objects (S3 OK, DB failed) are harmless and removed by an M6 sweeper after 7 days.
- **Why:** every partial failure (S3 OK/DB fail, commit OK/response lost, concurrent duplicates, month-boundary retries) ends in exactly one stored event, and no 200 is ever sent for an event we could lose.
- **Alternatives:** enqueue directly from ingestion (Redis down means lost or duplicated events); accept with 200 after the S3 write and ingest later from S3 (faster ack, but needs a reliable S3 scanner and gives no DB-level dedupe at request time); store payloads inline in Postgres as a fallback when S3 is down (more moving parts; provider retries already cover it).
- **Failure matrix:** 19 cases, in the M2 plan revision and, after slice 6, in PLAN.md §6.

### ADR-025: Secrets are envelope-encrypted with AES-256-GCM and bound to their row

- **Status:** Accepted (2026-12-28). Built in M2 slice 2 (`packages/crypto`, `@synchub/crypto`).
- **Decision:**
  - Each secret gets a random 32-byte data key (DEK). The DEK encrypts the secret; a versioned master key encrypts the DEK. Both layers are AES-256-GCM with a random 12-byte IV and a 16-byte tag.
  - Stored as one string: `v1.<keyVersion>.<wrappedDek>.<dekIv>.<dekTag>.<iv>.<tag>.<ciphertext>` (base64url).
  - The caller supplies the data layer's AAD, naming the row and column (`tenant:<id>|connection:<id>|access_token`), so a ciphertext copied into another row fails to decrypt. The key layer's AAD holds only the format and key version, so `rewrap()` needs no caller AAD.
  - Master keys come from `ENCRYPTION_KEYS` (`<version>:<base64>`, comma-separated; `_FILE` supported) and `ENCRYPTION_ACTIVE_KEY_VERSION`. Bad config stops the boot.
  - Errors are `CryptoError` with no data in the message. A `Keyring` serialises as version numbers only.
- **Rotation runbook:**
  1. Add the new key to `ENCRYPTION_KEYS` with a higher version and restart every service (all can now read both).
  2. Set `ENCRYPTION_ACTIVE_KEY_VERSION` to it and restart (new writes use it).
  3. `rewrap()` every row where `keyVersionOf()` is older (a job, added when the credentials are stored).
  4. Only then remove the old key. Keep it in the secret backup for as long as DB backups that need it exist.
- **Why:** a database dump alone reveals nothing; rotation rewrites 32-byte DEKs, not secrets; a KMS or Vault can replace the master key later.
- **Alternatives:** `pgcrypto` (the key travels in SQL and can be logged); one key with no envelope (rotation re-encrypts everything, no KMS path); libsodium (extra native dependency); KMS/Vault now (paid, or one more service).
- **Known limits:** JS strings cannot be wiped from memory; anyone holding both a master key and the DB can read everything; losing every copy of a master key loses those secrets (merchants must reconnect).

### ADR-026: Connector tables, one live owner per account, and narrow service roles

- **Status:** Accepted (2026-12-28). Built in M2 slice 3 (migrations `0004`, `0005`).
- **Decision:**
  - A unique index on `connections (provider, account_ref)`, ignoring `connecting` and `disconnected`, gives each provider account one live owner, so a webhook maps to one tenant. Unfinished OAuth attempts cannot reserve a shop.
  - `raw_events` has no unique key on the event id; `webhook_receipts` is the only duplicate check (a unique key on a partitioned table must include `received_at`, which would let copies through).
  - Child tables reference `connections (tenant_id, id)`, because foreign-key checks ignore RLS.
  - New roles, neither bypassing RLS: `ingestion_rw` (insert events, call `ingest_connection()`) and `relay_rw` (read the outbox across tenants through its own policy, update only `published_at`).
  - `app_rw` can write credentials but cannot select the ciphertext. It must upsert with literal values: reading `excluded.enc_access_token` needs the SELECT it does not have.
  - `ingest_connection()` and `prune_webhook_receipts()` (fixed 30 days, `worker_rw` only) are SECURITY DEFINER functions owned by `auth_lookup`. The tenant for ingestion comes from a signature-verified webhook. Suspended companies keep receiving; deleted ones do not.
  - `connection_credentials` stores the envelope strings of ADR-025, so there is no `enc_data_key` column; `master_key_version` stays for rotation.
  - `raw_events` partitions use a SQL function like `audit_logs`, not pg_partman.
- **Alternatives:** a BYPASSRLS role for ingestion and relay (one bug exposes every table); `worker_rw` for both (no new passwords, but a break-in at ingestion reaches the tokens).
- **To do:** a scheduled job must keep adding monthly partitions and call the prune function (M6). Slice 4 must handle a shop still live under another company when its new owner connects it.

### ADR-027: OAuth connects use a one-time state in Postgres, and the tenant always comes from the session

- **Status:** Accepted (2026-12-28). Built in M2 slice 4 (`apps/api/src/connections`, migration `0007`). Closes Q5.
- **Decision:**
  - The state is 256 random bits. `oauth_states` stores only its SHA-256 hash with the tenant, user, provider and requested account, for 10 minutes. The PKCE verifier is stored encrypted.
  - The callback first uses up the state with one `DELETE … RETURNING`, committed before anything else, so a link never works twice. RLS adds the company check, so switching company mid-flow ends in `invalid_state`.
  - The code exchange runs outside any DB transaction, with a 10 s limit (`OAUTH_EXCHANGE_TIMEOUT_MS`), and is never retried, because a code works once.
  - One transaction then saves the connection, the encrypted tokens, the audit row and the outbox event `connection.activated`. A per-account advisory lock makes simultaneous connects of one account safe.
  - Tokens are encrypted with AAD `tenant:<id>|connection:<id>|access_token` or `refresh_token` (`tokenAad()`). Workers need the same string.
  - **An account live in another company is refused** (`account_in_use`), without naming that company. The new token is dropped, not revoked, because revoking could cut off the other company. To move a shop, disconnect it there first.
  - The callback is a page load, so every failure, including the auth guard's, redirects to `/integrations?error=<code>`.
  - API keys cannot connect accounts (`user_required`).
  - OpenTelemetry recorded query strings, so `code`, `state` and `hmac` are now redacted in spans.
- **Why:** the api already depends on Postgres and the callback cannot finish without it. Redis would add a dependency and a failure mode for a flow people run a few times a month.
- **Alternatives:** Redis `GETDEL`; a signed state with no storage (cannot be made one-time); moving a shop to the newest company automatically (any shop staff who can install apps could cut off another company).
- **To do:** slice 7 consumes `connection.activated` to register webhooks (moved from slice 5, which only added Shopify to the registry: the event needs the outbox relay); slice 8 builds `/integrations` with a message per error code.

### ADR-028: The Shopify connector uses the GraphQL Admin API directly, with expiring tokens

- **Status:** Accepted (2026-12-29). Built in M2 slice 5 (`packages/connectors/shopify`).
- **Decision:**
  - A small `fetch` client with zod on every response, GraphQL only, API version pinned to `2026-10`. SyncHub's own API stays REST.
  - The shop domain is checked again right before it becomes a request host, and redirects are not followed, so the secret and tokens only go to `*.myshopify.com`.
  - Offline tokens expire (required for apps created since December 2026): access 1 h, refresh 90 days. `refresh()` returns the rotated refresh token; the caller must save the whole result.
  - Errors come from the GraphQL body as well as the status: `THROTTLED` arrives with HTTP 200 and waits for the missing points; `ACCESS_DENIED` and `invalid_grant` are `auth`; a 403 (flagged shop) is `permanent`.
  - `register()` lists, creates what is missing, then removes old addresses, so it can be rerun. `revoke()` uninstalls the app.
  - Webhooks are deduplicated by `X-Shopify-Webhook-Id` (the same across retries), not the event id.
  - The callback HMAC follows Shopify's `@shopify/shopify-api` (sorted, URL-encoded, hex), because the docs leave the encoding out. Its 90 s `timestamp` check is not copied: our state is already one-time and lasts 10 minutes.
  - Without `SHOPIFY_CLIENT_ID` and `SHOPIFY_CLIENT_SECRET` the api still starts and Shopify reports `provider_not_available`.
- **Alternatives:** `@shopify/shopify-api` (brings its own session and OAuth handling, which we have); the REST Admin API (Shopify's legacy API).
- **To do:** slice 7 registers webhooks on `connection.activated` and refreshes tokens under a row lock, so two workers cannot rotate at once. The GDPR webhook topics are set in the app configuration (M6).

### ADR-029: The Integrations page comes before the relay and ingestion, without a disconnect button

- **Status:** Accepted (2026-12-30). Built in M2 slice 8 (`apps/web/src/components/integrations`, `GET /v1/connections`).
- **Decision:**
  - Slice 8 moves ahead of slices 7 and 6: nobody could connect a tool from the web app, and the page makes the real-store check easy. Changes the order in ADR-024 for slice 8 only; the relay is still built before ingestion.
  - The api says which tools are available (enabled and with a connector), so the page never offers one that cannot connect.
  - No disconnect yet. Revoking needs the stored token, which `app_rw` cannot read (ADR-026), so it needs a worker job after slice 7.
  - The page shows that a store is connected and makes no claim that data is syncing.
- **Alternatives:** a tool list hard-coded in the web app (would offer Shopify without its credentials); connect from the dashboard (no place for several stores or callback errors).

### ADR-030: One shared app per provider; companies do not bring their own credentials

- **Status:** Accepted (2026-12-30). Explained in [oauth-multi-tenancy.md](oauth-multi-tenancy.md).
- **Decision:** SyncHub registers one app per provider. Its client ID and secret are platform configuration; each connected account gets its own encrypted token.
- **Why:** customers only approve access and never handle credentials, and there is one secret per provider to protect and rotate.
- **Consequence:** the production Shopify app needs public distribution, which requires review and cannot be changed after it is selected.
- **Alternatives:** credentials per company (more setup for customers, more secrets, and webhooks need the company before the signature check). Revisit when a customer requires it.

### ADR-031: Payment gateways are detected from orders, connected separately, and matched by a unique reference

- **Status:** Accepted (2026-12-30). Design only, not built: [payment gateways design](superpowers/specs/2026-12-30-payment-gateways-design.md).
- **Decision:**
  - The gateways a store uses are read from its orders, because no list of configured gateways was found in the Shopify API. The owner connects each one, adds one by hand, or skips it.
  - A gateway account is a normal `connections` row, linked to one or more stores. The link is created from the store saved in the one-time OAuth state, never from the callback URL.
  - A payment gets a store only through its matched order. Automatic matching needs a unique reference, or the shop domain with an order reference. An order number alone never matches. Amount and time only suggest, and a person confirms.
  - Anything unclear stays out of every store's totals. The database allows one active match per payment.
  - `orders`, `order_transactions` and `payments` carry `connection_id`. The idempotency key stays `(tenant_id, source, external_id)`.
  - COD shows a label and the paid/pending status from Shopify only.
- **Why:** two stores can share one gateway account and both have order `#1001`. An unassigned payment can be fixed later; a wrongly assigned one gives false numbers.
- **Consequence:** store sales come from Shopify transactions, so matching affects only gateway fees, refunds, disputes and payout shares.
- **Open:** which reference Shopify and each gateway share is not confirmed. A test with two stores on one account must pass (at least 95% automatic, zero wrong) before the Razorpay and Stripe connectors are built. If it fails, recommend one gateway account per store.
- **Alternatives:** the owner picks from a list (misses old gateways); Shopify data only (no Razorpay or Stripe fees, payouts or disputes); one gateway per store (wrong for real stores).

### ADR-032: A polling outbox relay, and connection setup as a repeatable job

- **Status:** Accepted (2026-12-31). Built in M2 slice 7 (`apps/outbox-relay`, `packages/queue`, `apps/workers`).
- **Decision:**
  - The relay locks up to 100 unpublished rows with `FOR UPDATE SKIP LOCKED`, adds them to BullMQ and marks them published in one transaction, every second. Delivery is **at least once**: the job ID is the outbox row ID, which removes most duplicates, and handlers must be safe to run twice. Order is not guaranteed, so handlers read current data.
  - The relay is its own service as `relay_rw`, without encryption keys. One queue, `domain-events`, carries every event type; the worker picks the handler and completes types it does not know.
  - The relay's Redis client fails fast, and the BullMQ queue is created only after Redis is ready. A `Queue` built while Redis is down never recovers (found by a test).
  - Tokens are refreshed when needed, 5 minutes before expiry, holding a row lock on `connection_credentials` during the provider call. That code never touches `connections`, because the api locks the two tables in the opposite order.
  - An `auth` failure sets `needs_reauth` and a `permanent` one sets `error`, unless the connection changed since the job read it (the owner reconnected). Temporary failures leave the status alone.
  - Webhooks are registered only when `INGESTION_PUBLIC_URL` is set. It stays empty until slice 6, because providers would otherwise call an address that cannot accept them.
  - A sweep every 15 minutes queues setup for active connections with no live subscription at the current address (`connections_missing_webhooks()`, IDs only, `worker_rw` only). It covers stores connected before slice 6, retries that ran out and jobs lost by Redis.
- **Why:** an event is saved with the data it describes and survives a crash or outage of Redis, the relay or a worker.
- **Alternatives:** the api adds to Redis directly (a crash in between loses the event); `LISTEN/NOTIFY` (does not work through pgbouncer transaction pooling and still needs polling); Debezium or Kafka (much more to run); the relay inside `workers` (would sit next to the token keys).
- **To do:** a similar sweep for `raw_events` stuck in `received`, because Redis can lose its last second of data (moved to M3, ADR-033). M6: refresh idle tokens before their 90 days end, delete old published rows, alert on `outbox_oldest_age_seconds`. A disconnect job can now be built.

### ADR-033: Ingestion is a small public service that can only add events

- **Status:** Accepted (2026-12-31). Built in M2 slice 6 (`apps/ingestion`, migration `0009`). Changes ADR-024 where noted.
- **Decision:**
  - Order: signature → find the connection → S3 PUT → one transaction (receipt, raw event, outbox row) → 200. Any failure is a 503.
  - **The connection is found before the S3 write (changes ADR-024).** Unknown shops never reach S3 and nothing is deleted. The old order deleted the object of an ignored webhook; if a shop disconnected between a delivery and its retry, that removed a payload a stored event pointed to.
  - **Bodies up to 10 MB (was 1 MB).** Shopify counts a 413 as a failure and deletes a subscription after 8 failures in a row, so one large product could stop a shop's product updates. Bodies are read before the signature can be checked, so at most 50 requests run at once and an upload may take 10 s.
  - Plain Fastify on two ports: 3200 is public (webhooks, `/healthz`), 3201 is internal (`/metrics`, `/healthz`, `/readyz`). The tunnel exposes only 3200.
  - Limits: 3 s in total, S3 1.5 s, waiting for a database connection 0.5 s, a statement 1 s. The statement limit is set on the `ingestion_rw` role, which works through pgbouncer.
  - No client-side query timeout. When `pg` gives up on a query inside a transaction, the connection can return to the pool with that transaction open, and the next request could commit a receipt without its event. The 3 s deadline answers 503 instead; late work may still commit, and the retry is then a duplicate.
  - Ingestion has its own storage key with `Write` on `synchub-raw` only. SeaweedFS ignores environment credentials once it has a config file, so compose writes both keys into one.
  - **The sweep for stuck `raw_events` moves to M3.** Nothing processes `raw_event.received` before the normalize worker, so every event would look stuck. Until then events stay `received`, and the first sweep picks them up.
- **Alternatives:** a route in the api (public webhook traffic next to sessions and `app_rw`); NestJS (one route does not need it); answering after the S3 write (needs an S3 scanner and cannot see duplicates on arrival).
- **Known limits:**
  - Shopify signs only the body, not the shop, topic or id headers. Someone who captured a delivery could resend it with other headers, so signatures are never logged or stored.
  - SeaweedFS `Write` includes delete, so a break-in at ingestion could destroy payloads, though not read them.
  - If the database host disappears without closing its connections, they stay stuck until the operating system gives up. Webhooks get 503 meanwhile.
- **To do:** M3: the normalize worker, the sweep, and moving the S3 client to a package once workers read payloads. With the disconnect job: act on `app/uninstalled`. M6: remove orphan S3 objects; alert on `too_large` and `unavailable`; accept `shop/redact` for shops that are already disconnected, which are ignored today, **before** the GDPR topics are turned on.
