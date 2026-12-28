import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from './client';
import { apiKeyByPrefix, invitationByHash, membershipAccess, userMemberships } from './lookups';
import { apiKeys, auditLogs, memberships, tenantSettings } from './schema';
import { setupTestDb, type TestDb } from './test-utils';
import { v7 } from 'uuid';

let t: TestDb;

/** Drizzle wraps driver errors ("Failed query"); the Postgres message is on `cause`. */
async function pgError(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    const err = e as Error & { cause?: Error };
    return err.cause?.message ?? err.message;
  }
  throw new Error('expected the query to fail');
}
const A = v7();
const B = v7();
const userA = v7();
const userB = v7();
let ownerRole = '';

beforeAll(async () => {
  t = await setupTestDb();
  const { rows } = await t.admin.query<{ id: string }>("SELECT id FROM roles WHERE name = 'owner'");
  ownerRole = rows[0]!.id;
  await t.admin.query(`INSERT INTO tenants (id, name, slug) VALUES ($1,'A','a'), ($2,'B','b')`, [
    A,
    B,
  ]);
  await t.admin.query(
    `INSERT INTO users (id, email, name) VALUES ($1,'a@x.io','A'), ($2,'b@x.io','B')`,
    [userA, userB],
  );
  for (const [tenant, user] of [
    [A, userA],
    [B, userB],
  ] as const) {
    await t.admin.query(
      `INSERT INTO memberships (id, tenant_id, user_id, role_id) VALUES ($1,$2,$3,$4)`,
      [v7(), tenant, user, ownerRole],
    );
    await t.admin.query(`INSERT INTO tenant_settings (tenant_id) VALUES ($1)`, [tenant]);
    await t.admin.query(
      `INSERT INTO api_keys (id, tenant_id, name, prefix, key_hash) VALUES ($1,$2,'k',$3,'h')`,
      [v7(), tenant, `p_${tenant.slice(-6)}`],
    );
  }
});
afterAll(async () => t?.close());

describe('structure', () => {
  it('no service role can bypass RLS', async () => {
    const { rows } = await t.admin.query(
      `SELECT rolname, rolbypassrls, rolsuper FROM pg_roles
       WHERE rolname IN ('app_rw','worker_rw','ingestion_rw','relay_rw')`,
    );
    expect(rows).toHaveLength(4);
    for (const r of rows) expect(r).toMatchObject({ rolbypassrls: false, rolsuper: false });
  });

  it('every table with a tenant_id column has RLS enabled, forced and a policy', async () => {
    const { rows } = await t.admin.query<{
      relname: string;
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
      policies: string;
    }>(`
      SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity,
             (SELECT count(*) FROM pg_policies p WHERE p.tablename = c.relname) AS policies
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r','p') AND NOT c.relispartition
        AND EXISTS (SELECT 1 FROM information_schema.columns k
                    WHERE k.table_schema='public' AND k.table_name=c.relname AND k.column_name='tenant_id')`);
    const names = rows.map((r) => r.relname).sort();
    expect(names).toEqual([
      'api_keys',
      'audit_logs',
      'connection_credentials',
      'connections',
      'invitations',
      'memberships',
      'oauth_states',
      'outbox_events',
      'raw_events',
      'sync_runs',
      'sync_state',
      'tenant_settings',
      'webhook_receipts',
      'webhook_subscriptions',
    ]);
    for (const r of rows) {
      expect(r.relrowsecurity, r.relname).toBe(true);
      expect(r.relforcerowsecurity, r.relname).toBe(true);
      expect(Number(r.policies), r.relname).toBeGreaterThan(0);
    }
  });

  it('seeds the four system roles with permissions', async () => {
    const { rows } = await t.admin.query(
      `SELECT r.name, count(*)::int AS n FROM roles r JOIN role_permissions rp ON rp.role_id = r.id GROUP BY r.name`,
    );
    expect(Object.fromEntries(rows.map((r) => [r.name, r.n]))).toMatchObject({
      owner: 10,
      admin: 9,
    });
    expect(rows.map((r) => r.name).sort()).toEqual(['admin', 'member', 'owner', 'viewer']);
  });
});

describe('tenant isolation (as app_rw)', () => {
  it('with no tenant set, every tenant table returns zero rows', async () => {
    for (const table of [
      'tenant_settings',
      'memberships',
      'api_keys',
      'audit_logs',
      'invitations',
    ]) {
      const r = await t.app.pool.query(`SELECT count(*)::int AS n FROM ${table}`);
      expect(r.rows[0].n, table).toBe(0);
    }
  });

  it('tenant A sees only its own rows', async () => {
    const rows = await withTenant(t.app.db, A, (tx) => tx.select().from(memberships));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tenantId).toBe(A);
  });

  it("tenant A cannot read tenant B's row even by its exact id or filter", async () => {
    const rows = await withTenant(t.app.db, A, (tx) =>
      tx.select().from(tenantSettings).where(eq(tenantSettings.tenantId, B)),
    );
    expect(rows).toEqual([]);
  });

  it('tenant A cannot insert a row for tenant B', async () => {
    const msg = await pgError(
      withTenant(t.app.db, A, (tx) =>
        tx.insert(apiKeys).values({ tenantId: B, name: 'x', prefix: 'evil', keyHash: 'h' }),
      ),
    );
    expect(msg).toMatch(/row-level security/);
  });

  it("tenant A cannot update or delete tenant B's rows (they are invisible: 0 rows)", async () => {
    const up = await withTenant(t.app.db, A, (tx) =>
      tx.update(apiKeys).set({ name: 'hacked' }).where(eq(apiKeys.tenantId, B)).returning(),
    );
    const del = await withTenant(t.app.db, A, (tx) =>
      tx.delete(apiKeys).where(eq(apiKeys.tenantId, B)).returning(),
    );
    expect(up).toHaveLength(0);
    expect(del).toHaveLength(0);
    const still = await t.admin.query(`SELECT name FROM api_keys WHERE tenant_id = $1`, [B]);
    expect(still.rows[0].name).toBe('k');
  });

  it('tenant A cannot move its own row to tenant B (WITH CHECK on update)', async () => {
    const msg = await pgError(
      withTenant(t.app.db, A, (tx) =>
        tx.update(apiKeys).set({ tenantId: B }).where(eq(apiKeys.tenantId, A)),
      ),
    );
    expect(msg).toMatch(/row-level security/);
  });

  it('the tenant setting does not leak to the next transaction on a pooled connection', async () => {
    await withTenant(t.app.db, A, (tx) => tx.select().from(memberships));
    const after = await t.app.pool.query(`SELECT count(*)::int AS n FROM memberships`);
    expect(after.rows[0].n).toBe(0);
  });

  it('an empty or garbage tenant setting matches nothing', async () => {
    await t.app.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.tenant_id', '', true)`);
      expect(await tx.select().from(memberships)).toHaveLength(0);
    });
  });
});

describe('audit log (append-only, partitioned)', () => {
  it('lets a tenant insert and read only its own entries', async () => {
    await withTenant(t.app.db, A, (tx) =>
      tx.insert(auditLogs).values({ tenantId: A, actorType: 'system', action: 'test.a' }),
    );
    await withTenant(t.app.db, B, (tx) =>
      tx.insert(auditLogs).values({ tenantId: B, actorType: 'system', action: 'test.b' }),
    );
    const rows = await withTenant(t.app.db, A, (tx) => tx.select().from(auditLogs));
    expect(rows.map((r) => r.action)).toEqual(['test.a']);
  });

  it('denies UPDATE and DELETE to the app role', async () => {
    expect(
      await pgError(withTenant(t.app.db, A, (tx) => tx.update(auditLogs).set({ action: 'x' }))),
    ).toMatch(/permission denied/);
    expect(await pgError(withTenant(t.app.db, A, (tx) => tx.delete(auditLogs)))).toMatch(
      /permission denied/,
    );
  });

  it('is partitioned and routes rows to the default or a monthly partition', async () => {
    const { rows } = await t.admin.query(
      `SELECT relkind FROM pg_class WHERE relname = 'audit_logs'`,
    );
    expect(rows[0].relkind).toBe('p');
    const part = await t.admin.query(
      `SELECT count(*)::int AS n FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhparent WHERE c.relname = 'audit_logs'`,
    );
    expect(part.rows[0].n).toBe(14); // default + current month + 12 ahead
    const landed = await t.admin.query(
      `SELECT tableoid::regclass::text AS part FROM audit_logs WHERE action = 'test.a'`,
    );
    expect(landed.rows[0].part).toMatch(/^audit_logs_\d{4}_\d{2}$/);
    // The helper is idempotent and can add the month after the pre-created window.
    await t.admin.query(
      `SELECT audit_create_partition((date_trunc('month', now()) + interval '14 months')::date)`,
    );
  });
});

describe('pre-tenant lookups (SECURITY DEFINER functions)', () => {
  it("lists a user's companies although RLS hides memberships from app_rw", async () => {
    expect((await t.app.pool.query('SELECT count(*)::int AS n FROM memberships')).rows[0].n).toBe(
      0,
    );
    const list = await userMemberships(t.app.db, userA);
    expect(list).toEqual([
      { tenantId: A, tenantName: 'A', tenantSlug: 'a', roleName: 'owner', status: 'active' },
    ]);
  });

  it('returns role and permissions only for the exact user and company pair', async () => {
    const own = await membershipAccess(t.app.db, userA, A);
    expect(own?.roleName).toBe('owner');
    expect(own?.permissions).toContain('apikeys:write');
    expect(await membershipAccess(t.app.db, userA, B)).toBeNull();
  });

  it('does not return members of deleted or suspended companies', async () => {
    await t.admin.query(`UPDATE tenants SET status = 'suspended' WHERE id = $1`, [B]);
    expect(await membershipAccess(t.app.db, userB, B)).toBeNull();
    await t.admin.query(`UPDATE tenants SET status = 'trial' WHERE id = $1`, [B]);
    expect(await membershipAccess(t.app.db, userB, B)).not.toBeNull();
  });

  it('finds an API key by prefix and an invitation by token hash', async () => {
    const key = await apiKeyByPrefix(t.app.db, `p_${A.slice(-6)}`);
    expect(key).toMatchObject({ tenantId: A, keyHash: 'h', revokedAt: null });
    expect(await apiKeyByPrefix(t.app.db, 'nope')).toBeNull();
    await t.admin.query(
      `INSERT INTO invitations (id, tenant_id, email, role_id, token_hash, expires_at) VALUES ($1,$2,'n@x.io',$3,'hash1', now() + interval '1 day')`,
      [v7(), A, ownerRole],
    );
    expect(await invitationByHash(t.app.db, 'hash1')).toMatchObject({
      tenantId: A,
      email: 'n@x.io',
      acceptedAt: null,
    });
    expect(await invitationByHash(t.app.db, 'other')).toBeNull();
  });

  it('is not executable by a role outside the app roles', async () => {
    await t.admin.query(
      `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='stranger') THEN CREATE ROLE stranger NOLOGIN; END IF; END $$`,
    );
    const client = await t.admin.connect();
    try {
      await client.query('SET ROLE stranger');
      await expect(client.query('SELECT * FROM auth_api_key_by_prefix($1)', ['x'])).rejects.toThrow(
        /permission denied/,
      );
    } finally {
      await client.query('RESET ROLE');
      client.release();
    }
  });
});
