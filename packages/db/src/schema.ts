import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { v7 } from 'uuid';
import { createdAt, id, tenantId, updatedAt } from './columns';

// ---------------------------------------------------------------------------
// Platform tables: no tenant_id, no RLS. Access is controlled by grants.
// ---------------------------------------------------------------------------

export const tenants = pgTable('tenants', {
  id: id(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  status: text('status', { enum: ['trial', 'active', 'suspended', 'deleted'] })
    .notNull()
    .default('trial'),
  region: text('region').notNull().default('eu'),
  timezone: text('timezone').notNull().default('UTC'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * Global identity, managed by Better Auth. One user can belong to many tenants through `memberships`.
 * Auth tables (users, sessions, accounts, verifications, two_factors) have no tenant_id and no RLS.
 */
export const users = pgTable('users', {
  id: id(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  twoFactorEnabled: boolean('two_factor_enabled').notNull().default(false),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const sessions = pgTable(
  'sessions',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    token: text('token').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    /** The company the user is currently working in. Set after login or when switching. */
    activeTenantId: uuid('active_tenant_id').references(() => tenants.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

export const accounts = pgTable(
  'accounts',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
    scope: text('scope'),
    /** Password hash (scrypt) for the credential provider. Never returned by the API. */
    password: text('password'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('accounts_user_idx').on(t.userId)],
);

/** Email verification and password-reset tokens. */
export const verifications = pgTable(
  'verifications',
  {
    id: id(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('verifications_identifier_idx').on(t.identifier)],
);

/** TOTP secret and backup codes (encrypted by Better Auth). */
export const twoFactors = pgTable(
  'two_factors',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    secret: text('secret').notNull(),
    backupCodes: text('backup_codes').notNull(),
    verified: boolean('verified').default(true),
    failedVerificationCount: integer('failed_verification_count').default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
  },
  (t) => [index('two_factors_user_idx').on(t.userId)],
);

/** System roles: owner, admin, member, viewer. Seeded by migration. */
export const roles = pgTable('roles', {
  id: id(),
  name: text('name').notNull().unique(),
  description: text('description'),
});

/** Permission strings such as `connections:write`. Seeded by migration. */
export const permissions = pgTable('permissions', {
  id: id(),
  key: text('key').notNull().unique(),
  description: text('description'),
});

export const rolePermissions = pgTable(
  'role_permissions',
  {
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    permissionId: uuid('permission_id')
      .notNull()
      .references(() => permissions.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.roleId, t.permissionId] })],
);

// ---------------------------------------------------------------------------
// Tenant tables: tenant_id NOT NULL, RLS enabled and forced (see migrations).
// ---------------------------------------------------------------------------

export const tenantSettings = pgTable('tenant_settings', {
  tenantId: tenantId()
    .primaryKey()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  settings: jsonb('settings').notNull().default({}),
  dataRetentionDays: integer('data_retention_days').notNull().default(365),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const memberships = pgTable(
  'memberships',
  {
    id: id(),
    tenantId: tenantId().references(() => tenants.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id),
    status: text('status', { enum: ['active', 'suspended'] })
      .notNull()
      .default('active'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('memberships_tenant_user_uq').on(t.tenantId, t.userId)],
);

export const invitations = pgTable(
  'invitations',
  {
    id: id(),
    tenantId: tenantId().references(() => tenants.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('invitations_tenant_email_idx').on(t.tenantId, t.email)],
);

/** The key itself is shown once; only an argon2 hash and a short prefix are stored. */
export const apiKeys = pgTable(
  'api_keys',
  {
    id: id(),
    tenantId: tenantId().references(() => tenants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    prefix: text('prefix').notNull(),
    keyHash: text('key_hash').notNull(),
    scopes: text('scopes')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('api_keys_prefix_uq').on(t.prefix),
    index('api_keys_tenant_idx').on(t.tenantId),
  ],
);

/**
 * Append-only. The migration makes it a table partitioned by month and revokes UPDATE/DELETE.
 * The primary key includes created_at because a partition key must be part of it.
 */
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id')
      .notNull()
      .$defaultFn(() => v7()),
    tenantId: tenantId(),
    actorUserId: uuid('actor_user_id'),
    actorType: text('actor_type', { enum: ['user', 'api_key', 'system'] }).notNull(),
    action: text('action').notNull(),
    targetType: text('target_type'),
    targetId: text('target_id'),
    metadata: jsonb('metadata').notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.id, t.createdAt] }),
    index('audit_logs_tenant_created_idx').on(t.tenantId, t.createdAt),
  ],
);

// ---------------------------------------------------------------------------
// Connectors and ingestion (M2, ADR-026). Every tenant table here has RLS.
// Child tables reference `connections` by (tenant_id, connection_id), because foreign-key checks
// ignore RLS: a single-column key would let one tenant's row point at another tenant's connection.
// ---------------------------------------------------------------------------

/** Catalogue of connectors. Platform table, seeded by migration, read-only to the app roles. */
export const providers = pgTable('providers', {
  code: text('code').primaryKey(),
  name: text('name').notNull(),
  apiVersion: text('api_version'),
  enabled: boolean('enabled').notNull().default(false),
  scopes: text('scopes')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const connections = pgTable(
  'connections',
  {
    id: id(),
    tenantId: tenantId().references(() => tenants.id, { onDelete: 'cascade' }),
    provider: text('provider')
      .notNull()
      .references(() => providers.code),
    /** Shop domain, portal id… The connector normalises it (Shopify domains are lower-case). */
    accountRef: text('account_ref').notNull(),
    status: text('status', {
      enum: ['connecting', 'active', 'needs_reauth', 'paused', 'error', 'disconnected'],
    })
      .notNull()
      .default('connecting'),
    scopes: text('scopes')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
    /** Last successful OAuth approval. Null until then; `createdAt` never moves on a reconnect. */
    connectedAt: timestamp('connected_at', { withTimezone: true }),
    errorCode: text('error_code'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('connections_tenant_id_uq').on(t.tenantId, t.id),
    unique('connections_tenant_account_uq').on(t.tenantId, t.provider, t.accountRef),
    // One live owner per provider account, so a webhook maps to exactly one tenant. `connecting`
    // is excluded: an unfinished OAuth attempt must not reserve someone else's shop.
    uniqueIndex('connections_live_account_uq')
      .on(t.provider, t.accountRef)
      .where(sql`status NOT IN ('connecting', 'disconnected')`),
    check(
      'connections_status_check',
      sql`status IN ('connecting', 'active', 'needs_reauth', 'paused', 'error', 'disconnected')`,
    ),
  ],
);

/**
 * One-time tickets for OAuth connects in progress (ADR-027). Deleted when the callback arrives;
 * leftovers are removed when the company starts its next connect.
 */
export const oauthStates = pgTable(
  'oauth_states',
  {
    /** SHA-256 of the state. The raw value only travels in the browser. */
    stateHash: text('state_hash').primaryKey(),
    tenantId: tenantId().references(() => tenants.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    provider: text('provider')
      .notNull()
      .references(() => providers.code),
    accountRef: text('account_ref'),
    /** Envelope-encrypted PKCE verifier, only for providers that use PKCE. */
    encPkceVerifier: text('enc_pkce_verifier'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('oauth_states_tenant_idx').on(t.tenantId, t.expiresAt)],
);

/** Envelope-encrypted tokens (ADR-025). The api can write them but cannot read them back. */
export const connectionCredentials = pgTable(
  'connection_credentials',
  {
    connectionId: uuid('connection_id').primaryKey(),
    tenantId: tenantId(),
    encAccessToken: text('enc_access_token').notNull(),
    encRefreshToken: text('enc_refresh_token'),
    /** Lets key rotation find rows that still use an old master key. */
    masterKeyVersion: integer('master_key_version').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    foreignKey({
      name: 'connection_credentials_connection_fk',
      columns: [t.tenantId, t.connectionId],
      foreignColumns: [connections.tenantId, connections.id],
    }).onDelete('cascade'),
  ],
);

export const webhookSubscriptions = pgTable(
  'webhook_subscriptions',
  {
    id: id(),
    tenantId: tenantId(),
    connectionId: uuid('connection_id').notNull(),
    topic: text('topic').notNull(),
    externalId: text('external_id').notNull(),
    address: text('address').notNull(),
    status: text('status', { enum: ['active', 'missing', 'removed'] })
      .notNull()
      .default('active'),
    lastVerifiedAt: timestamp('last_verified_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('webhook_subscriptions_topic_uq').on(t.connectionId, t.topic),
    index('webhook_subscriptions_tenant_idx').on(t.tenantId, t.connectionId),
    foreignKey({
      name: 'webhook_subscriptions_connection_fk',
      columns: [t.tenantId, t.connectionId],
      foreignColumns: [connections.tenantId, connections.id],
    }).onDelete('cascade'),
  ],
);

export const syncState = pgTable(
  'sync_state',
  {
    id: id(),
    tenantId: tenantId(),
    connectionId: uuid('connection_id').notNull(),
    entity: text('entity').notNull(),
    cursor: jsonb('cursor'),
    lastFullSyncAt: timestamp('last_full_sync_at', { withTimezone: true }),
    highWatermark: timestamp('high_watermark', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('sync_state_entity_uq').on(t.connectionId, t.entity),
    index('sync_state_tenant_idx').on(t.tenantId, t.connectionId),
    foreignKey({
      name: 'sync_state_connection_fk',
      columns: [t.tenantId, t.connectionId],
      foreignColumns: [connections.tenantId, connections.id],
    }).onDelete('cascade'),
  ],
);

export const syncRuns = pgTable(
  'sync_runs',
  {
    id: id(),
    tenantId: tenantId(),
    connectionId: uuid('connection_id').notNull(),
    kind: text('kind', { enum: ['backfill', 'reconcile', 'resync'] }).notNull(),
    entity: text('entity').notNull(),
    status: text('status', { enum: ['pending', 'running', 'succeeded', 'failed', 'cancelled'] })
      .notNull()
      .default('pending'),
    total: integer('total'),
    processed: integer('processed').notNull().default(0),
    failed: integer('failed').notNull().default(0),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('sync_runs_tenant_idx').on(t.tenantId, t.connectionId, t.createdAt),
    foreignKey({
      name: 'sync_runs_connection_fk',
      columns: [t.tenantId, t.connectionId],
      foreignColumns: [connections.tenantId, connections.id],
    }).onDelete('cascade'),
  ],
);

/**
 * The only duplicate check for webhooks. Not partitioned, so a retry that crosses a month boundary
 * is still caught. Rows older than 30 days are removed by prune_webhook_receipts().
 */
export const webhookReceipts = pgTable(
  'webhook_receipts',
  {
    provider: text('provider').notNull(),
    accountRef: text('account_ref').notNull(),
    providerEventId: text('provider_event_id').notNull(),
    tenantId: tenantId().references(() => tenants.id, { onDelete: 'cascade' }),
    receivedAt: timestamp('received_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => [
    primaryKey({
      name: 'webhook_receipts_pk',
      columns: [t.provider, t.accountRef, t.providerEventId],
    }),
    index('webhook_receipts_received_idx').on(t.receivedAt),
  ],
);

/** The migration makes it a table partitioned by month on received_at. The payload lives in S3. */
export const rawEvents = pgTable(
  'raw_events',
  {
    id: uuid('id')
      .notNull()
      .$defaultFn(() => v7()),
    tenantId: tenantId(),
    connectionId: uuid('connection_id').notNull(),
    provider: text('provider').notNull(),
    providerEventId: text('provider_event_id').notNull(),
    topic: text('topic').notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    s3Key: text('s3_key').notNull(),
    payloadHash: text('payload_hash').notNull(),
    status: text('status', { enum: ['received', 'processed', 'skipped_stale', 'failed'] })
      .notNull()
      .default('received'),
    processedAt: timestamp('processed_at', { withTimezone: true }),
    error: text('error'),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ name: 'raw_events_id_received_at_pk', columns: [t.id, t.receivedAt] }),
    index('raw_events_tenant_event_idx').on(t.tenantId, t.connectionId, t.providerEventId),
    index('raw_events_tenant_received_idx').on(t.tenantId, t.receivedAt),
    foreignKey({
      name: 'raw_events_connection_fk',
      columns: [t.tenantId, t.connectionId],
      foreignColumns: [connections.tenantId, connections.id],
    }).onDelete('cascade'),
  ],
);

/** Written in the same transaction as the data change; the relay publishes it. Ids only, no PII. */
export const outboxEvents = pgTable(
  'outbox_events',
  {
    id: id(),
    tenantId: tenantId().references(() => tenants.id, { onDelete: 'cascade' }),
    aggregateType: text('aggregate_type').notNull(),
    aggregateId: uuid('aggregate_id').notNull(),
    eventType: text('event_type').notNull(),
    payload: jsonb('payload').notNull().default({}),
    createdAt: createdAt(),
    publishedAt: timestamp('published_at', { withTimezone: true }),
  },
  (t) => [
    index('outbox_events_unpublished_idx')
      .on(t.createdAt)
      .where(sql`published_at IS NULL`),
    index('outbox_events_tenant_idx').on(t.tenantId),
  ],
);
