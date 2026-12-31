# SyncHub: Master Plan

> The design source of truth. Progress is tracked in [PROGRESS.md](PROGRESS.md), decisions in [DECISIONS.md](DECISIONS.md), and branch rules in [../CONTRIBUTING.md](../CONTRIBUTING.md).

## 0. Context
Online businesses run on many SaaS tools: Shopify (catalog and orders), Stripe (payments), Zendesk (support), HubSpot (CRM) and Google Sheets (manual reporting). The same customer exists separately in each tool, so staff re-enter data by hand, records drift apart, and nobody sees the whole picture of a customer.

**Goal:** a multi-tenant SaaS (working name *SyncHub*). Each business (tenant) connects its tools once. The platform then:
1. ingests data (historical backfill plus real-time webhooks),
2. normalizes it into a **unified model** (Customer, Order, Payment, Ticket, Product),
3. resolves identities into one **Customer 360**,
4. **syncs data back out** (HubSpot, Sheets, and others) with field mappings,
5. runs **automation rules and recipes**,
6. does all of this with production-grade isolation, security, reliability and observability.

**Niche:** e-commerce SMBs, served with prebuilt recipes rather than a blank automation builder (where Zapier and Make compete).

**Guiding principle:** build the MVP on the *final* foundations (tenant isolation, idempotency, outbox, `entity_links`, structured logs, partitioning), so later phases add features without a rewrite.

---

## 1. Feature scope by phase
| Phase | Features |
|---|---|
| **MVP (P1)** | Signup and workspaces, RBAC, connector marketplace, OAuth connect for Shopify, Stripe, HubSpot and Google Sheets, backfill, real-time webhooks, unified model, identity resolution by email, Customer 360, field mapping UI, write-back to HubSpot and Sheets, sync log with retry, connection health, email alerts |
| **P2** | Zendesk, rules engine and recipes, billing (Stripe Billing, usage metering), Slack alerts, analytics (LTV, refund rate, ticket volume), GDPR export/delete UI, admin back office, audit log UI |
| **P3** | More connectors (WooCommerce, Mailchimp, QuickBooks, Intercom), public API and outgoing webhooks, SSO/SAML, AI features (ticket summaries, churn risk, natural-language queries), agency multi-workspace, EU data residency, SOC 2 |

---

## 2. Architecture

```
External SaaS (Shopify, Stripe, Zendesk, HubSpot, Sheets)
   │ webhooks                                    ▲ API writes
   ▼                                             │
[Cloudflare free: TLS/WAF/Tunnel] → [Ingestion svc] → S3 raw + raw_events → Queue (ingest.*)
                                                    │
[Next.js Web] ⇄ [Core API (NestJS)] ⇄ PostgreSQL (RLS) ⇄ [Workers]
                       │                    ▲          ├─ normalize-worker
                       │                    │          ├─ identity-worker
                       ▼                    │          ├─ outbound-worker (per-provider queues)
                    Redis (cache, rate      │          ├─ rules-worker
                    limits, dedup, queues)  │          └─ backfill/reconcile-worker
                                            │
                             [Outbox relay] ┘ → Queue (domain.*)
                             [Scheduler]  → token refresh, webhook audit, reconciliation, partitions
```

### Services (deployed separately, from one monorepo)
| Service | Responsibility |
|---|---|
| `web` | Next.js dashboard: onboarding, connections, mappings, Customer 360, logs, rules, billing |
| `api` | NestJS REST API: auth context, tenants, RBAC, connections, mappings, rules, queries; OAuth callback endpoints |
| `ingestion` | `POST /webhooks/:provider/:connectionId`: verify signature, check timestamp, dedupe, store raw, enqueue, return 200 in under 200 ms |
| `workers` | Queue consumers (normalize, identity, outbound, rules, backfill, reconcile) |
| `outbox-relay` | Polls `outbox_events` and publishes domain events to the queue |
| `scheduler` | Cron jobs: token refresh, webhook subscription audit, nightly reconciliation, partition maintenance, usage rollups, retention purge |
| `admin` | Internal back office (separate auth, IP-restricted) |

### Connector SDK (`packages/connectors/<provider>`)
Every connector implements:
```ts
interface Connector {
  meta: { provider, apiVersion, scopes, entities, rateLimit }
  auth: { authorizeUrl(state, pkce), exchangeCode(), refresh(), revoke() }
  webhooks: { register(), unregister(), list(), verify(req), parse(req): RawEvent[] }
  backfill(entity, cursor): AsyncIterable<{ records, nextCursor }>   // resumable
  fetchUpdatedSince(entity, since)                                     // reconciliation
  toUnified(entity, record): UnifiedEntity                             // pure, unit-tested
  fromUnified(entity, unified, mapping): ProviderPayload
  write(entity, payload, link?): { externalId }                        // idempotent upsert
  classifyError(err): 'retryable' | 'rate_limited' | 'auth' | 'permanent'
}
```

---

## 3. Multi-tenancy model
- **Shared DB, shared schema, `tenant_id` on every tenant row, plus PostgreSQL Row-Level Security.**
- The request middleware takes `tenant_id` **only from the verified session or API key**, then runs `SET LOCAL app.tenant_id` inside the transaction.
- Policy on every tenant table: `USING (tenant_id = current_setting('app.tenant_id')::uuid)`.
- DB roles: `app_rw` (no `BYPASSRLS`), `worker_rw` (also reads `connection_credentials`), `migrator`, `readonly_analytics`.
- Fairness: per-tenant concurrency limits in the queues, a per-tenant per-provider rate-limit bucket in Redis, and a per-tenant API rate limit.
- Escape hatch: very large tenants move to a dedicated DB or Citus shard. The routing lives in `tenants.db_shard`.

---

## 4. Database schema (PostgreSQL 16)

**Conventions**
- IDs are UUIDv7. Every tenant table has `tenant_id uuid NOT NULL`, `created_at`, `updated_at` and RLS enabled, and its indexes start with `tenant_id`.
- Synced-entity columns: `source text, external_id text, source_updated_at timestamptz, version int, deleted_at timestamptz, raw jsonb`, with `UNIQUE(tenant_id, source, external_id)`.
- Money is `amount_minor bigint` plus `currency char(3)`. All timestamps are UTC.

### 4.1 Tenancy and access
| Table | Key columns | Notes |
|---|---|---|
| `tenants` | id, name, slug UNIQUE, plan_id, status (trial/active/suspended/deleted), region, db_shard, timezone | No RLS (platform table) |
| `tenant_settings` | tenant_id PK, settings jsonb, data_retention_days | |
| `users` | id, email UNIQUE, name, auth_provider_id, mfa_enabled, last_login_at | Global identity |
| `memberships` | tenant_id, user_id, role_id, status; UNIQUE(tenant_id,user_id) | One user can belong to many tenants |
| `roles` / `permissions` / `role_permissions` | system roles: owner, admin, member, viewer | Permission strings such as `connections:write` |
| `invitations` | tenant_id, email, role_id, token_hash, expires_at, accepted_at | |
| `api_keys` | tenant_id, name, prefix, key_hash (argon2), scopes[], last_used_at, expires_at, revoked_at | Shown once, stored hashed |
| `sso_configs` | tenant_id, type (saml/oidc), metadata jsonb, enforced | P3 |

### 4.2 Billing
| `plans` | id, code, limits jsonb (connections, events/mo, users), price_ids |
|---|---|
| `subscriptions` | tenant_id, stripe_customer_id, stripe_subscription_id, status, current_period_end |
| `usage_counters` | tenant_id, period (month), metric, value; UNIQUE(tenant_id,period,metric) |
| `invoices` | tenant_id, stripe_invoice_id, amount_minor, status, pdf_url |

### 4.3 Connectors
| Table | Key columns | Notes |
|---|---|---|
| `providers` | code PK, name, api_version, enabled, scopes | Catalog |
| `connections` | tenant_id, provider, account_ref (shop domain, portal ID), status (connecting/active/needs_reauth/paused/error/disconnected), scopes[], last_synced_at, error_code | UNIQUE(tenant_id, provider, account_ref) |
| `connection_credentials` | connection_id PK, tenant_id, enc_access_token, enc_refresh_token, master_key_version, expires_at | Only `worker_rw` can read it; the OAuth path can only write (ADR-026) |
| `webhook_subscriptions` | tenant_id, connection_id, topic, external_id, address, status, last_verified_at | Audited daily |
| `sync_state` | tenant_id, connection_id, entity, cursor jsonb, last_full_sync_at, high_watermark | UNIQUE(connection_id, entity) |
| `sync_runs` | tenant_id, connection_id, kind (backfill/reconcile/resync), entity, status, total, processed, failed, started_at, finished_at | Progress shown in the UI |
| `oauth_states` | state_hash PK, tenant_id, user_id, provider, account_ref, enc_pkce_verifier, expires_at | One-time, 10 minutes, deleted by the callback (ADR-027) |

### 4.4 Ingestion
| `raw_events` (partitioned monthly by received_at) | tenant_id, connection_id, provider, provider_event_id, topic, received_at, s3_key, payload_hash, status (received/processed/skipped_stale/failed), processed_at, error. Duplicates are checked in `webhook_receipts` (ADR-024, ADR-026) |
|---|---|

### 4.5 Unified data
| Table | Key columns |
|---|---|
| `customers` | tenant_id, email_norm, phone_e164, first_name, last_name, merged_into, lifetime_value_minor, currency, first_seen_at, last_seen_at, deleted_at; INDEX(tenant_id,email_norm), INDEX(tenant_id,phone_e164) |
| `customer_identities` | tenant_id, customer_id, source, external_id, email, match_rule, confidence; UNIQUE(tenant_id,source,external_id) |
| `customer_merge_history` | tenant_id, winner_id, loser_id, reason, actor (system/user), undone_at |
| `addresses` | tenant_id, customer_id, type, line1, city, region, postal, country |
| `products` / `product_variants` | synced columns + title, sku, price_minor, inventory, status |
| `orders` | synced columns + connection_id (the store), customer_id, order_number (display only, not unique across stores), status, financial_status, fulfillment_status, total_minor, currency, placed_at |
| `order_line_items` | tenant_id, order_id, variant_id, sku, qty, unit_price_minor |
| `payments` | synced columns + connection_id (the gateway account), gateway, method, customer_id, amount_minor, currency, status, method_brand, last4 (no PAN, ever) |
| `refunds` | synced columns + payment_id, order_id, amount_minor, reason |
| `store_gateways` / `store_gateway_links` | gateways a store uses; which gateway connection serves each ([design](superpowers/specs/2026-12-30-payment-gateways-design.md), ADR-031) |
| `order_transactions` | synced columns + connection_id (the store), order_id, gateway, method, kind, status, amount_minor, currency, payment_ref |
| `payment_matches` | tenant_id, payment_id, order_id, store connection_id, level, evidence, state, confirmed_by; at most one active match per payment |
| `balance_entries` | synced columns + connection_id, payment_id, payout_id, gross_minor, fee_minor, tax_minor, net_minor, currency |
| `payouts` / `disputes` | synced columns + connection_id, amount_minor, currency, status; payouts: bank_reference; disputes: payment_id |
| `billing_subscriptions` | synced columns (Stripe subscriptions) + customer_id, status, mrr_minor |
| `tickets` / `ticket_messages` | synced columns + customer_id, subject, status, priority, channel; messages: author_type, body_enc |
| `crm_deals` | synced columns + customer_id, stage, amount_minor |
| `tags` / `entity_tags` | tenant-scoped tags |
| `timeline_events` (partitioned) | tenant_id, customer_id, type, entity_type, entity_id, occurred_at, summary — the Customer 360 feed |

### 4.6 Sync and mapping
| Table | Key columns | Notes |
|---|---|---|
| **`entity_links`** | tenant_id, entity_type, entity_id, connection_id, external_id, last_pushed_hash, last_pushed_at; UNIQUE(connection_id, entity_type, entity_id), UNIQUE(connection_id, external_id) | Idempotent write-back and echo/loop detection |
| `field_mappings` | tenant_id, connection_id, entity, direction, current_version_id, enabled | |
| `mapping_versions` | mapping_id, version, spec jsonb (field→field, transforms, source-of-truth per field), created_by | Lets a mapping be rolled back |
| `sync_events` (partitioned) | tenant_id, connection_id, direction (in/out), entity_type, entity_id, operation, status (pending/succeeded/failed/dead), attempts, error_class, error_message, http_status, duration_ms, trace_id, payload_s3_key | Feeds the tenant-facing sync log |
| `dead_letters` | tenant_id, queue, job_id, payload_ref, error, failed_at, replayed_at, replayed_by | |
| `sync_conflicts` | tenant_id, entity_type, entity_id, field, our_value, their_value, resolution, resolved_by | |

### 4.7 Eventing, automation, notifications, API
| `outbox_events` | id, tenant_id, aggregate_type, aggregate_id, event_type, payload jsonb, created_at, published_at; INDEX(published_at) WHERE published_at IS NULL |
|---|---|
| `recipes` | code, name, description, template jsonb (platform-level) |
| `rules` / `rule_versions` | tenant_id, name, enabled, trigger_event, conditions jsonb, actions jsonb, max_runs_per_hour |
| `rule_executions` (partitioned) | tenant_id, rule_version_id, trigger_event_id, chain_depth, status, actions_result jsonb, duration_ms |
| `notifications` / `notification_preferences` / `alert_channels` | per user/tenant, type, channel (email/slack/in_app), read_at |
| `webhook_endpoints` / `webhook_deliveries` | tenant outgoing webhooks: url, secret_enc, events[], status, attempts, response_code (P3) |

### 4.8 Compliance and admin
| `audit_logs` (partitioned, append-only; UPDATE/DELETE revoked) | tenant_id, actor_type (user/api_key/system/admin), actor_id, action, target_type, target_id, ip, user_agent, before/after jsonb (PII redacted), at |
|---|---|
| `data_requests` | tenant_id, type (export/delete), subject (customer email/id), source (user/shopify_gdpr), status, due_at, completed_at, artifact_s3_key |
| `retention_policies` | tenant_id, entity, keep_days |
| `impersonation_sessions` | admin_user_id, tenant_id, reason, ticket_ref, started_at, ended_at |

**Partitioning and retention:** pg_partman manages monthly partitions of `raw_events`, `sync_events`, `audit_logs`, `timeline_events` and `rule_executions`. Defaults: raw payloads 30 days, sync_events 90 days, audit_logs 1 year+ (then archived to S3 with Object Lock).

---

## 5. Core flows

**A. Onboarding:** signup (Better Auth or Keycloak) → create tenant, owner membership and trial subscription → "Connect your tools" wizard → choose a recipe.

**B. OAuth connect:**
1. Generate `state` (stored as a SHA-256 hash) and, for PKCE providers, a verifier (stored encrypted), valid for 10 minutes.
2. Redirect to the provider.
3. The callback validates `state` and, for Shopify, the shop domain and HMAC.
4. Exchange the code for tokens.
5. Envelope-encrypt the tokens (app-level AES-256-GCM with a versioned master key) and store them in `connection_credentials`.
6. Register webhooks (`webhook_subscriptions`).
7. Create `sync_runs(backfill)` → status `active`.

**C. Backfill:**
1. A per-entity job pages through the provider (Shopify Bulk Operations for large stores), governed by the Redis token bucket.
2. Each page is written to S3 raw, then `toUnified`, then upserted with a version check.
3. Commit the `sync_state.cursor` after each page.
4. Update `sync_runs` progress.
5. If the job is killed, it resumes from the last cursor.

**D. Real-time inbound (core loop):**
1. Ingestion verifies the signature and finds the connection. An unknown shop is answered with 200 and ignored.
2. It puts the payload in S3 under a fixed key.
3. One transaction inserts `webhook_receipts` (a conflict means a duplicate), `raw_events` and `outbox_events`, then it returns 200. The outbox relay queues `raw_event.received` (ADR-024, ADR-033).
4. The normalize-worker:
   - loads the event, runs `toUnified`,
   - **skips if `source_updated_at` ≤ the stored value** (handles out-of-order events),
   - **echo check**: the payload hash equals `entity_links.last_pushed_hash`, so the event was our own write and is skipped,
   - upserts the entity, then runs identity resolution,
   - writes a `timeline_events` row,
   - writes an `outbox_events` row, all in **one transaction**.
5. The outbox relay publishes `order.created`, which triggers the rules-worker and outbound jobs.

**E. Outbound write-back:**
1. The outbound-worker loads the mapping version and builds the payload with `fromUnified`.
2. It looks up `entity_links`: if a link exists it updates the record. If not, it searches the provider by a natural key (email) before creating, which prevents duplicates.
3. It writes, stores the external_id and `last_pushed_hash`, and logs a `sync_events` row.
4. Errors are routed by `classifyError`:
   - `retryable` → exponential backoff with jitter, up to 8 attempts,
   - `rate_limited` → delay by `Retry-After`,
   - `auth` → mark the connection `needs_reauth`, pause its queue, alert,
   - `permanent` → straight to the dead-letter queue with the reason.

**F. Identity resolution:**
1. Normalize email (lowercase, trim; Gmail dots stay, as a conservative choice) and phone (E.164).
2. Match order: exact provider link → email → phone + name (confidence < 1, flagged for review).
3. Never auto-merge on low confidence.
4. Merges are recorded in `customer_merge_history`, and an unmerge restores the identities.

**G. Reconciliation (nightly):** `fetchUpdatedSince(last_full_sync)` per entity fixes drift, and a count-comparison report is shown to the tenant.

**H. Connection lifecycle:**
- The scheduler refreshes tokens 10 minutes before expiry.
- `app/uninstalled` or a revoked token → `disconnected` or `needs_reauth`, jobs paused, tenant notified.
- A daily job lists webhooks with each provider and re-registers any that are missing.

**I. GDPR:**
- Shopify `customers/data_request`, `customers/redact` and `shop/redact`, plus in-app requests, create `data_requests`.
- An export job builds a JSON bundle in S3 (signed URL).
- A delete job deletes or anonymizes the customer across tables and S3 raw payloads, and propagates the deletion to destinations where configured.
- Deadline tracking via `due_at`.

**J. Tenant offboarding:** revoke tokens → unregister webhooks → delete data after a 30-day grace period → retain the audit log per policy.

**K. Rules:**
1. A domain event triggers matching rules.
2. Evaluate the conditions (JSONLogic).
3. Run the actions as outbound jobs.
4. `chain_depth` is carried in event metadata and capped at 3. There is a per-rule hourly limit.
5. Results go to `rule_executions`.

---

## 6. Failure and edge-case matrix
| Scenario | Handling |
|---|---|
| Duplicate webhook, also at the same moment or in the next month | `webhook_receipts` primary key → 200 and skip |
| Out-of-order events | `source_updated_at`/version check → skip stale |
| Backfill vs. webhook race | Same version check; both paths idempotent |
| S3 or DB down or slow at ingestion | 503 within 3 s, provider retries; the retry overwrites the same S3 object |
| Ingestion commits but the 200 is lost | The retry finds the receipt → 200, still one event |
| Queue down at ingestion | No effect: ingestion only writes the outbox, which grows until the relay can publish |
| Shop disconnects between a delivery and its retry | 200 and ignored; the stored payload stays |
| Webhook over 10 MB | 413, error log and metric; Shopify may drop the subscription, which the audit restores |
| Too many webhooks at once | 503 before the body is read |
| Shopify removes failing webhooks (8 retries over 4 h) | Frequent subscription audit and re-register, then catch-up reconciliation |
| Event saved but not published | Transactional outbox |
| Retry creates a destination duplicate | `entity_links` plus search-before-create plus idempotency keys |
| Two-way sync echo loop | `last_pushed_hash` echo detection plus per-field source of truth |
| Conflicting edits | Per-field source-of-truth policy; otherwise last-write-wins by timestamp; logged in `sync_conflicts` |
| Poison message | Classified as permanent → DLQ with reason → replay from the UI or admin |
| 429 / quota | Redis token bucket + `Retry-After` + HubSpot daily-cap tracking |
| Provider outage | Circuit breaker per provider; queues hold the work; resume automatically |
| Token expired, revoked or uninstalled | Refresh ahead of expiry → `needs_reauth`, pause, notify |
| API version deprecated | Pinned versions, contract tests, quarterly upgrade checklist |
| Schema drift / custom fields | Unknown fields kept in `raw`; mapping validation and dry-run |
| Sheets column renamed or deleted, manual edits | Header validation, hidden `_synchub_id` column, batch writes, alert on mismatch |
| Missing or shared email | No auto-merge; low-confidence matches go to review |
| Wrong merge | Reversible unmerge from history |
| Rule loops | Chain-depth cap, cycle detection, per-rule rate limit |
| Worker killed mid-job | Graceful SIGTERM drain, job lease/visibility timeout, steps safe to repeat |
| Redis loss | AOF persistence + replicas; critical queues on SQS; rebuildable from `raw_events` |
| Region/AZ failure, data loss | Multi-AZ RDS, PITR (RPO ≤ 5 min, RTO ≤ 1 h), quarterly restore drill |
| Noisy neighbour | Per-tenant concurrency and rate limits; plan-limit throttling |
| Plan limit exceeded | Soft warning at 80%, throttle at 100%, never drop data silently |
| Currency/timezone | Minor units + ISO currency; UTC storage; tenant TZ for display |
| Clock skew | Compare timestamps from the provider, not our clock |

---

## 7. Security (defense in depth)
1. **Identity and access**: Better Auth (organizations + 2FA plugins) or Keycloak, MFA (required for owners and admins), SSO in P3, RBAC guard on every route, hashed and scoped API keys, session timeout.
2. **Tenant isolation**: tenant taken only from verified auth, RLS everywhere, the app role without BYPASSRLS, CI tests that attempt cross-tenant access, signed URLs scoped per tenant.
3. **Data protection**: TLS 1.2+ (Cloudflare edge plus origin certificate), HSTS, encrypted VM disk + MinIO server-side encryption, app-level envelope encryption of credentials with a versioned master key in Docker secrets/SOPS (a per-tenant data key optional), encrypted off-box backups, field-level encryption for ticket bodies and phone numbers, no card data stored (out of PCI scope), PII redacted in logs.
4. **Application**: OWASP Top 10, zod validation on every DTO, parameterized ORM queries, CSRF tokens, strict CORS, CSP and security headers (helmet), SSRF guard on outgoing webhooks (block private IPs, resolve DNS before connecting), request size limits, rate limiting per IP, tenant and key.
5. **Integrations**: HMAC + timestamp (5-minute window) verification, OAuth state + PKCE, minimal scopes, Shopify shop-domain validation, **Shopify Protected Customer Data approval** before launch.
6. **Infrastructure**:
   - Cloudflare Tunnel, so the VM has **no open inbound ports**; Cloudflare free WAF rules and DDoS protection; host firewall (ufw) denies everything inbound.
   - Postgres, Redis and MinIO are reachable only on a private Docker network.
   - SSH by key only, through Cloudflare Access or Tailscale (free); fail2ban; unattended security upgrades.
   - Containers run as non-root with read-only filesystems where possible; secrets live in Docker secrets or SOPS, never in git.
   - The infrastructure config (compose files, Ansible) is reviewed in PRs.
7. **Supply chain**: Dependabot, Semgrep OSS (CodeQL if the repo is public), gitleaks, Trivy image scanning, pinned base images, SBOM (Syft).
8. **Detection and response**: append-only audit logs (DB grants revoke UPDATE/DELETE; archived to a MinIO bucket with object lock), Grafana alerts on signature-failure spikes, unusual logins and admin actions, CrowdSec (OSS) on the host, incident-response runbook. Penetration test: OWASP ZAP in CI now; an external pentest once revenue allows.
9. **Compliance**: GDPR (DPA, export/delete flows, retention), EU region option (P3), SOC 2 Type II roadmap (controls are built in from day one).

---

## 8. Observability
**Logs**: pino JSON → Promtail/Alloy → Loki (self-hosted or Grafana Cloud free). Required fields: `ts, level, service, env, version, trace_id, span_id, tenant_id, connection_id, provider, job_id, event_id, entity, direction, attempt, duration_ms, error_class, error_code`. PII and token redaction is applied centrally.

**Metrics (Prometheus/Grafana)**
| Area | Metrics |
|---|---|
| Ingestion | `webhooks_received_total{provider,status}`, `webhook_signature_failures_total{provider}`, `ingest_latency_seconds` |
| Queue | `queue_depth{queue}`, `queue_oldest_job_age_seconds{queue}`, `jobs_processed_total{queue,status}`, `job_retries_total`, `dlq_size{queue}` |
| Sync | `sync_jobs_total{provider,direction,status}`, **`sync_e2e_latency_seconds{provider}` (p50/p95/p99)**, `records_synced_total`, `backfill_progress_ratio` |
| Provider APIs | `provider_requests_total{provider,status_class}`, `provider_429_total`, `provider_latency_seconds`, `provider_quota_remaining`, `circuit_breaker_state` |
| Connections | `connections{provider,status}`, `token_refresh_failures_total` |
| Identity / rules | `identity_merges_total`, `identity_unmatched_ratio`, `rule_executions_total{status}` |
| Infra | CPU and memory, `pg_connections`, slow queries, replication lag, Redis memory and evictions |
| Business | active tenants, events per tenant (via ClickHouse/usage_counters), data freshness per connection |

Never use `tenant_id` as a Prometheus label. Per-tenant analysis goes through logs or ClickHouse.

**Traces**: OpenTelemetry auto-instrumentation plus manual spans. Trace context is carried through job metadata (webhook → queue → worker → provider call). Backend: Tempo (self-hosted or Grafana Cloud free).

**Errors**: GlitchTip self-hosted, or the Sentry free plan (same SDK), tagged with tenant and connection.

**SLOs**
- API availability: best effort on the single free VM; 99.9% after the upgrade to multi-node managed infrastructure.
- 95% of inbound events synced to destinations within 60 s.
- DLQ rate below 0.1% of jobs.
- Dashboard p95 below 500 ms.

**Alerts** (Grafana Alerting → email/Telegram/Discord; Uptime Kuma for external uptime checks):
- queue age over 5 min,
- DLQ growth,
- provider 5xx/429 spike,
- spike in signature failures,
- token refresh failures,
- DB CPU or connections over 80%,
- replication lag,
- SLO burn rate (multi-window).

**Tenant-facing**: sync log (status, reason, retry), connection health and last-synced time, backfill progress, reconciliation report.

---

## 9. Technology stack: free to start, paid only when revenue justifies it

**Rule:** everything is open source and self-hosted, or on a permanent free tier. Code only talks to **standard interfaces**: the Postgres protocol, the Redis protocol, the S3 API, OIDC and OTLP. Moving to paid managed services later is then a **config change, not a rewrite**.

| Layer | Free choice (now) | Paid upgrade path (later) |
|---|---|---|
| Language / monorepo | TypeScript (Node 26 LTS), pnpm + Turborepo | — |
| Backend / frontend | NestJS; Next.js + Tailwind + shadcn/ui + TanStack Query | — |
| Database | **PostgreSQL 16 self-hosted in Docker** + Drizzle + pg_partman + PgBouncer (all OSS). Optional hosted free tiers: Neon or Supabase (small storage cap; Supabase pauses idle projects) | Managed Postgres (RDS, Neon/Supabase paid) |
| Queue / cache / rate limits | **Redis or Valkey self-hosted** (AOF on) + BullMQ (OSS). Avoid Upstash's free tier for BullMQ: constant polling uses up the command quota | Managed Redis; SQS/Kafka later |
| Long workflows | BullMQ Flows (parent/child jobs) instead of Temporal (too heavy to self-host on a small VM) | Temporal Cloud or self-hosted |
| Object storage | **MinIO self-hosted** (S3 API, supports object lock), or Cloudflare R2's free tier for off-box backups | S3 / R2 paid |
| Auth | **Better Auth** (OSS library; organizations, RBAC, 2FA plugins, data kept in our Postgres) or **Keycloak** self-hosted (OIDC, SSO, MFA) | Clerk/Auth0, or keep the self-hosted one |
| Secrets / encryption | App-level envelope encryption: AES-256-GCM via Node `crypto`, master key(s) from Docker secrets or **SOPS + age**-encrypted files, `key_version` stored for rotation. Optional: **Infisical** (OSS) self-hosted | AWS KMS / Vault |
| Analytics | Postgres materialized views; ClickHouse OSS self-hosted only if needed | ClickHouse Cloud |
| Hosting | See §9.1 | AWS ECS/EKS + Terraform |
| Edge / TLS / WAF / DDoS | **Cloudflare free plan** (DNS, TLS, basic WAF rules, DDoS protection, rate-limit rule) + **Cloudflare Tunnel** (no open inbound ports) | Cloudflare Pro, or AWS WAF |
| CI/CD | **GitHub Actions** (free minutes for private repos, unlimited for public) + GitHub Container Registry | — |
| Observability | **Grafana + Prometheus + Loki + Tempo self-hosted** (OSS), or the **Grafana Cloud free tier** to save VM RAM. OpenTelemetry SDK (OSS) | Grafana Cloud paid / Datadog |
| Error tracking | **GlitchTip** self-hosted (OSS, Sentry-SDK compatible), or Sentry's free developer plan | Sentry Team |
| Alerting | Grafana Alerting → email, Telegram or Discord webhooks (free) | PagerDuty/Opsgenie |
| Uptime / status page | **Uptime Kuma** self-hosted (OSS) | Better Stack |
| Email | **Mailpit** locally; Brevo or Resend free tiers in prod (low daily limits) | Postmark/SES |
| Feature flags | DB table `feature_flags` (tenant_id, flag, enabled), or **Unleash OSS** | LaunchDarkly |
| Security scanning | Dependabot, **Semgrep OSS**, **Trivy**, **gitleaks**, **OWASP ZAP**; CodeQL (free for public repos only) | GitHub Advanced Security / Snyk |
| Billing (our SaaS) | Stripe: no monthly fee, test mode free, pay only a per-transaction fee once revenue arrives | — |
| Local webhook testing | Cloudflare Tunnel or ngrok free; Stripe CLI `stripe listen`; Shopify CLI | — |

**Provider sandboxes (all free):**
- Shopify Partner account + unlimited development stores.
- Stripe test mode.
- HubSpot developer account + test portals.
- Google Cloud project with the Sheets API (free quota; service account or OAuth).
- Zendesk: there is no permanent free plan, only a 14-day trial. So Zendesk moves to P2 and is developed against recorded fixtures plus a trial window. **Freshdesk's free plan** is a free support-tool alternative to connect first.

### 9.1 Free deployment topology
| Stage | Where it runs |
|---|---|
| **Dev** | Your machine: `docker compose` (Postgres, Redis, MinIO, Mailpit, Grafana stack, GlitchTip) + Cloudflare Tunnel for provider webhooks |
| **Staging / pilot prod** | One free VM: **Oracle Cloud Always Free ARM** (up to 4 OCPU / 24 GB RAM; needs card verification, capacity can be scarce, idle instances can be reclaimed). Run **Docker Compose** (or **Coolify**, an OSS self-hosted PaaS) behind Cloudflare Tunnel. Frontend optionally on Cloudflare Pages (free); Vercel Hobby is non-commercial only, so avoid it for a paid SaaS |
| **Backups** | Nightly `pg_dump` + **WAL-G** continuous WAL archiving → Cloudflare R2 free tier (off-box, so point-in-time restore works); weekly restore test in CI |

### 9.2 Docker infrastructure (all environments)
All infrastructure runs in Docker. The same images go from a laptop to staging to prod; only env vars and secrets change.

**Compose files** (`infra/compose/`)
- `compose.base.yml`: services shared by every environment.
- `compose.dev.yml`: hot reload, bind mounts, Mailpit, exposed ports.
- `compose.prod.yml`: pinned image tags from GHCR, resource limits, no exposed ports except via cloudflared.
- Compose **profiles** start only what is needed: `core`, `observability`, `tools`.

**Services**
| Group | Containers |
|---|---|
| App | `web`, `api`, `ingestion`, `worker-normalize`, `worker-outbound`, `worker-rules`, `worker-backfill`, `scheduler`, `outbox-relay`, `admin`, `migrator` (one-shot, runs before the app starts) |
| Data | `postgres` (16 + pg_partman), `pgbouncer`, `redis` (AOF), `minio`, `wal-g` (backup sidecar/cron) |
| Edge | `cloudflared` (tunnel; the only way in) |
| Observability | `prometheus`, `grafana`, `loki`, `alloy` (logs/metrics/trace collector), `tempo`, `glitchtip` (+ its worker), `uptime-kuma`, `postgres-exporter`, `redis-exporter`, `cadvisor`, `node-exporter` |
| Dev tools | `mailpit`, `stripe-cli` (webhook forwarding) |

**Networks**
- `edge`: cloudflared ↔ web/api/ingestion only.
- `app`: application services.
- `data` (internal: true): Postgres, PgBouncer, Redis, MinIO; no internet access and never exposed.
- `obs`: monitoring.

The database cannot be reached from outside, even if the host firewall is misconfigured.

**Dockerfile standards** (one shared pattern for every Node app)
- Multi-stage build (deps → build → runtime), `node:22-alpine` or distroless runtime, pinned by digest.
- `pnpm deploy --prod` so only production dependencies ship; `.dockerignore` excludes `.env`, `.git` and tests.
- Runs as **non-root** (`USER node`), `read_only: true` root filesystem + `tmpfs` for /tmp, `cap_drop: [ALL]`, `no-new-privileges`.
- A `HEALTHCHECK` on each service (`/healthz` liveness, `/readyz` readiness checking DB/Redis); `depends_on: condition: service_healthy`.
- Images labelled with git SHA and version; scanned with Trivy in CI; SBOM generated with Syft.

**Runtime settings**
- `restart: unless-stopped`.
- CPU and memory limits per container, so one worker can't starve Postgres.
- Log rotation (`json-file`, max-size/max-file), with logs also shipped to Loki.
- Graceful shutdown: `stop_grace_period: 60s`; workers drain jobs on SIGTERM.
- **Secrets**: Docker secrets (files in `/run/secrets`), decrypted from SOPS at deploy time, never baked into images or env files committed to git.
- **Volumes**: named volumes for postgres, redis, minio, grafana and loki. Postgres WAL is archived off-box by WAL-G → R2.
- **Scaling on one VM**: `docker compose up --scale worker-outbound=3`; workers are stateless, so scaling is just more replicas.

**Deploys**
1. CI builds and pushes `ghcr.io/<org>/synchub-<svc>:<sha>`.
2. Ansible on the VM: `docker compose pull`, then run the `migrator`.
3. Blue-green per service (`api-blue`/`api-green`): health check, switch the cloudflared target, stop the old color.
4. Rollback: redeploy the previous SHA tag.

**Testing**: Testcontainers spins up real Postgres, Redis and MinIO containers inside integration tests and CI.

**Path to paid infrastructure**: the same images run unchanged on ECS/Kubernetes later. Only the data containers are replaced by managed services, through env vars.

**Honest trade-offs of the free setup (accepted for MVP and pilot):**
- A single VM is a single point of failure, with no multi-AZ deployment and no SLA. The availability target drops to "best effort" until the first paying customers; the 99.9% SLO applies only after the upgrade.
- Free tiers have limits: email per day, Grafana Cloud series, R2 storage.
- Time replaces money: we operate Postgres, Redis, backups and patching ourselves.
- **Upgrade trigger:** first paying tenants, or the VM sustaining over 70% CPU/RAM. Then move to managed Postgres + Redis and 2+ app nodes, with the same code and different env vars.

---

## 10. Repository layout
```
synchub/
  apps/
    web/            # Next.js dashboard
    admin/          # internal back office
    api/            # NestJS core API + OAuth callbacks
    ingestion/      # webhook receiver
    workers/        # normalize, identity, outbound, rules, backfill, reconcile
    scheduler/      # cron jobs
    outbox-relay/
  packages/
    db/             # Drizzle schema, migrations, RLS policies, seed
    domain/         # unified entity types, zod schemas, events
    connectors/     # sdk/ + shopify/ stripe/ hubspot/ google-sheets/ zendesk/
    queue/          # BullMQ wrappers, retry policies, tenant fairness
    crypto/         # app-level envelope encryption (AES-256-GCM, versioned master key)
    observability/  # logger, metrics, tracing setup, PII redaction
    auth/           # tenant context, RBAC guards
    config/         # env validation
  infra/
    compose/        # compose.base.yml, compose.dev.yml, compose.prod.yml (postgres, pgbouncer, redis, minio, apps, grafana stack, glitchtip, uptime-kuma)
    ansible/        # VM hardening + deploy (ufw, fail2ban, docker, cloudflared, wal-g)
    terraform/      # added later for the paid cloud migration
  docs/             # ADRs, runbooks, connector guides
  .github/workflows/
```

---

## 11. Environments and delivery
- Environments: `local` (docker compose: Postgres, Redis, MinIO, Mailpit), `staging` and `prod` as separate compose projects on the free VM (separate DBs, separate secrets, separate provider apps).
- CI (GitHub Actions): lint → typecheck → unit → integration (Testcontainers) → tenant-isolation tests → Semgrep/Trivy/gitleaks → build images to GHCR → deploy to staging over SSH/Ansible → e2e smoke → manual approval → prod deploy with **blue-green containers** (start new → health check → switch → stop old) and one-command rollback to the previous image tag.
- Migrations follow the expand/contract pattern and run as a separate migrator task before deploys.
- Feature flags (`feature_flags` table or Unleash OSS) per tenant for gradual connector rollout.
- Runbooks per alert in `docs/runbooks/`; on-call rotation once there are paying tenants.

---

## 12. Testing strategy
| Level | What |
|---|---|
| Unit | `toUnified`/`fromUnified` transformers (fixture payloads per provider), identity rules, rule evaluation, error classification |
| Integration | API + Postgres + Redis via Testcontainers; RLS policies; outbox; idempotent upserts |
| Contract | Against provider sandboxes (Shopify dev store, Stripe test mode, HubSpot developer test account, test Google Sheet, Zendesk sandbox), nightly |
| Tenant isolation | Automated suite: tenant A's credentials hit every endpoint for tenant B's IDs and must get 404 |
| E2E | Playwright: signup → connect → backfill → order → HubSpot + Sheet updated |
| Load | k6: webhook bursts (e.g. 500 req/s), backfill of 1M orders, multi-tenant fairness |
| Chaos | Kill workers mid-job, stop Redis, have a provider return 500/429 → no data loss, no duplicates |
| Security | OWASP ZAP baseline in CI, dependency/secret scanning, yearly external penetration test |

---

## 13. Roadmap (milestones)
| # | Milestone | Done when |
|---|---|---|
| M0 | Foundations: monorepo, docker-compose (all free OSS services), CI on GitHub Actions, observability package, config, Cloudflare Tunnel | A hello-world api and worker are deployed to dev with logs, metrics and traces visible |
| M1 | Tenancy and auth: tenants, users, memberships, RBAC, RLS, audit_logs, API keys | Tenant-isolation suite passes |
| M2 | Connector SDK + credentials (app-level envelope encryption) + OAuth flow + webhook ingestion + raw_events + outbox | A Shopify dev store connects; webhooks land in raw_events |
| M3 | Shopify backfill + normalize → customers, products, orders; sync_state/sync_runs; Customer 360 v1 | 10k-order store backfills and resumes after a kill |
| M4 | Payment gateways per store (M4a detection, COD and method labels · M4b Razorpay and Stripe connectors · M4c payouts, disputes, matching) + identity resolution + timeline | One customer is linked across Shopify and Stripe; two stores sharing one gateway account, with the same order numbers, get no wrong matches |
| M5 | Outbound: HubSpot + Sheets, entity_links, field mappings UI, sync log, DLQ + replay, echo detection | Order → HubSpot deal + Sheet row in under 60 s, no duplicates on retry |
| M6 | Hardening: reconciliation, webhook audit, token refresh, circuit breakers, alerts, SLO dashboards, GDPR webhooks, load and chaos tests | Chaos/load test criteria met; Shopify app review checklist passed |
| **MVP launch** | Beta with 3–5 pilot tenants | |
| M7 | Zendesk, rules engine and recipes, notifications (email/Slack) | |
| M8 | Billing and usage metering, plan limits, admin back office, GDPR UI | |
| M9 | Analytics (ClickHouse), more connectors, public API/webhooks, SSO, AI features | |

---

## 14. Verification (end-to-end)
1. `docker compose -f infra/compose/compose.base.yml -f infra/compose/compose.dev.yml --profile core --profile observability up` brings up the full stack locally (every container healthy); `pnpm test` runs unit and integration tests, including RLS and tenant isolation.
2. Connect the Shopify dev store, Stripe test account, HubSpot test portal and a Google Sheet in staging.
3. Create an order in Shopify. Expect a raw_event, an order upsert, the customer linked to the Stripe payment, a HubSpot contact and deal, and a Sheet row, within 60 s, all visible in the sync log and the trace.
4. Re-send the same webhook → no duplicate anywhere.
5. Send an older "update" after a newer one → stale event skipped (logged as `skipped_stale`).
6. Revoke the HubSpot token → job classified as `auth`, connection `needs_reauth`, alert sent; reconnect → replay from the DLQ succeeds.
7. Kill a worker mid-backfill → it resumes from the cursor and the counts match the reconciliation report.
8. Use tenant B's API key against tenant A's IDs → 404 every time.
9. Check the Grafana dashboards: e2e latency p95, queue age, DLQ size, provider errors. Trigger a test alert.
10. Send the Shopify `customers/redact` webhook → customer anonymized, `data_requests` completed before `due_at`.
