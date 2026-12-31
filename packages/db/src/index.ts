export * from './schema';
export { createDb, withTenant, type Db, type DbHandle, type Tx } from './client';
export { runMigrations, MIGRATIONS_DIR, type RolePasswords } from './migrate';

/** Lookups that must work before a tenant is known. Implemented as SECURITY DEFINER functions. */
export {
  userMemberships,
  membershipAccess,
  invitationByHash,
  apiKeyByPrefix,
  ingestConnection,
  connectionsMissingWebhooks,
  pruneWebhookReceipts,
  type IngestConnection,
  type MembershipSummary,
  type MembershipAccess,
  type InvitationLookup,
  type ApiKeyLookup,
} from './lookups';

/** Query helpers re-exported so apps use the same drizzle-orm copy as the schema (avoids duplicate-type errors). */
export { and, asc, desc, eq, gt, inArray, isNull, lte, sql } from 'drizzle-orm';
