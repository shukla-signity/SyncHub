import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import { Pool } from 'pg';
import * as schema from './schema';

export type Db = NodePgDatabase<typeof schema>;
/** The transaction handle passed to `withTenant` callbacks. */
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export interface DbHandle {
  db: Db;
  pool: Pool;
  close(): Promise<void>;
}

/** Connects with the given URL. The app must use the `app_rw` or `worker_rw` role, never a superuser. */
export function createDb(
  connectionString: string,
  opts: {
    max?: number;
    /** Longest wait for a free or new connection. Default: no limit. */
    acquireTimeoutMs?: number;
    onError?: (err: Error) => void;
  } = {},
): DbHandle {
  const pool = new Pool({
    connectionString,
    max: opts.max ?? 10,
    connectionTimeoutMillis: opts.acquireTimeoutMs,
  });
  // An idle connection dropped by a Postgres restart emits `error`. Without a listener Node exits;
  // the pool has already removed that connection, and the next query opens a new one.
  pool.on('error', opts.onError ?? (() => undefined));
  return { db: drizzle(pool, { schema }), pool, close: () => pool.end() };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Runs `fn` in a transaction scoped to one tenant. Sets `app.tenant_id` with set_config(..., true),
 * the bound-parameter form of SET LOCAL, so the value cannot be injected and it ends with the
 * transaction (safe with pgbouncer transaction pooling).
 *
 * `tenantId` must come from verified auth (session or API key), never from a request body.
 */
export async function withTenant<T>(
  db: Db,
  tenantId: string,
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  if (!UUID_RE.test(tenantId)) throw new Error('withTenant: tenantId must be a UUID');
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`);
    return fn(tx);
  });
}
