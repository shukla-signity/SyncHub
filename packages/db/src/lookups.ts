import { sql } from 'drizzle-orm';
import type { Db, Tx } from './client';

type Runner = Db | Tx;

export interface MembershipSummary {
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
  roleName: string;
  status: string;
}

export interface MembershipAccess {
  roleName: string;
  status: string;
  permissions: string[];
}

export interface InvitationLookup {
  id: string;
  tenantId: string;
  email: string;
  roleId: string;
  roleName: string;
  expiresAt: Date;
  acceptedAt: Date | null;
}

export interface ApiKeyLookup {
  id: string;
  tenantId: string;
  keyHash: string;
  scopes: string[];
  expiresAt: Date | null;
  revokedAt: Date | null;
}

const toDate = (v: unknown): Date | null => (v == null ? null : new Date(v as string));

/** Companies a user belongs to. Call with a user id taken from a verified session. */
export async function userMemberships(db: Runner, userId: string): Promise<MembershipSummary[]> {
  const res = await db.execute(sql`SELECT * FROM auth_user_memberships(${userId}::uuid)`);
  return res.rows.map((r) => ({
    tenantId: r.tenant_id as string,
    tenantName: r.tenant_name as string,
    tenantSlug: r.tenant_slug as string,
    roleName: r.role_name as string,
    status: r.status as string,
  }));
}

/** Role and permissions of a user in one company, or null if they are not a member. */
export async function membershipAccess(
  db: Runner,
  userId: string,
  tenantId: string,
): Promise<MembershipAccess | null> {
  const res = await db.execute(
    sql`SELECT * FROM auth_membership_access(${userId}::uuid, ${tenantId}::uuid)`,
  );
  const r = res.rows[0];
  if (!r) return null;
  return {
    roleName: r.role_name as string,
    status: r.status as string,
    permissions: (r.permissions as string[]) ?? [],
  };
}

export async function invitationByHash(
  db: Runner,
  tokenHash: string,
): Promise<InvitationLookup | null> {
  const res = await db.execute(sql`SELECT * FROM auth_invitation_by_hash(${tokenHash})`);
  const r = res.rows[0];
  if (!r) return null;
  return {
    id: r.id as string,
    tenantId: r.tenant_id as string,
    email: r.email as string,
    roleId: r.role_id as string,
    roleName: r.role_name as string,
    expiresAt: new Date(r.expires_at as string),
    acceptedAt: toDate(r.accepted_at),
  };
}

export async function apiKeyByPrefix(db: Runner, prefix: string): Promise<ApiKeyLookup | null> {
  const res = await db.execute(sql`SELECT * FROM auth_api_key_by_prefix(${prefix})`);
  const r = res.rows[0];
  if (!r) return null;
  return {
    id: r.id as string,
    tenantId: r.tenant_id as string,
    keyHash: r.key_hash as string,
    scopes: (r.scopes as string[]) ?? [],
    expiresAt: toDate(r.expires_at),
    revokedAt: toDate(r.revoked_at),
  };
}

export interface IngestConnection {
  tenantId: string;
  connectionId: string;
}

/**
 * Which company owns a provider account. Call only after the webhook signature is verified.
 * Null for an unknown, unfinished or disconnected account. Needs the ingestion_rw role.
 */
export async function ingestConnection(
  db: Runner,
  provider: string,
  accountRef: string,
): Promise<IngestConnection | null> {
  const res = await db.execute(sql`SELECT * FROM ingest_connection(${provider}, ${accountRef})`);
  const r = res.rows[0];
  if (!r) return null;
  return { tenantId: r.tenant_id as string, connectionId: r.connection_id as string };
}

/** Deletes duplicate-check rows older than 30 days, across tenants. Needs the worker_rw role. */
export async function pruneWebhookReceipts(db: Runner): Promise<number> {
  const res = await db.execute(sql`SELECT prune_webhook_receipts() AS n`);
  return Number(res.rows[0]?.n ?? 0);
}

/**
 * Active connections with no live webhook subscription at `address`, across tenants, at most 100.
 * Ids only. Needs the worker_rw role; the work itself still runs inside withTenant.
 */
export async function connectionsMissingWebhooks(
  db: Runner,
  provider: string,
  address: string,
): Promise<IngestConnection[]> {
  const res = await db.execute(
    sql`SELECT * FROM connections_missing_webhooks(${provider}, ${address})`,
  );
  return res.rows.map((r) => ({
    tenantId: r.tenant_id as string,
    connectionId: r.connection_id as string,
  }));
}
