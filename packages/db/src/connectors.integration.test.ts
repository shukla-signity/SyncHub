import { eq } from 'drizzle-orm';
import { v7 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from './client';
import { connectionsMissingWebhooks, ingestConnection, pruneWebhookReceipts } from './lookups';
import {
  connectionCredentials,
  connections,
  oauthStates,
  outboxEvents,
  providers,
  rawEvents,
  syncState,
  webhookReceipts,
  webhookSubscriptions,
} from './schema';
import { setupTestDb, type TestDb } from './test-utils';

let t: TestDb;
const A = v7();
const B = v7();
const connA = v7();
const connB = v7();
const SHOP_A = 'a.myshopify.com';
const SHOP_B = 'b.myshopify.com';

/** Drizzle wraps driver errors; the Postgres message is on `cause`. */
async function pgError(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    const err = e as Error & { cause?: Error };
    return err.cause?.message ?? err.message;
  }
  throw new Error('expected the query to fail');
}

const count = async (q: string, params: unknown[] = []): Promise<number> =>
  (await t.admin.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${q}`, params)).rows[0]!.n;

const addConnection = (tenant: string, shop: string, status = 'active', id = v7()) =>
  t.admin.query(
    `INSERT INTO connections (id, tenant_id, provider, account_ref, status) VALUES ($1,$2,'shopify',$3,$4)`,
    [id, tenant, shop, status],
  );

/**
 * What ingestion does for one verified webhook: receipt, event and outbox row in one transaction.
 * Returns false for a duplicate.
 */
function ingest(eventId: string, opts: { receivedAt?: Date; failAfterReceipt?: boolean } = {}) {
  return withTenant(t.ingestion.db, A, async (tx) => {
    const receipt = await tx
      .insert(webhookReceipts)
      .values({ provider: 'shopify', accountRef: SHOP_A, providerEventId: eventId, tenantId: A })
      .onConflictDoNothing({
        target: [
          webhookReceipts.provider,
          webhookReceipts.accountRef,
          webhookReceipts.providerEventId,
        ],
      });
    if (receipt.rowCount === 0) return false;
    if (opts.failAfterReceipt) throw new Error('boom');
    const rawId = v7();
    await tx.insert(rawEvents).values({
      id: rawId,
      tenantId: A,
      connectionId: connA,
      provider: 'shopify',
      providerEventId: eventId,
      topic: 'orders/create',
      s3Key: `raw/shopify/${SHOP_A}/${eventId}.json`,
      payloadHash: 'h',
      receivedAt: opts.receivedAt,
    });
    await tx.insert(outboxEvents).values({
      tenantId: A,
      aggregateType: 'raw_event',
      aggregateId: rawId,
      eventType: 'raw_event.received',
    });
    return true;
  });
}

beforeAll(async () => {
  t = await setupTestDb('synchub_connectors_test');
  await t.admin.query(`INSERT INTO tenants (id, name, slug) VALUES ($1,'A','a'), ($2,'B','b')`, [
    A,
    B,
  ]);
  await addConnection(A, SHOP_A, 'active', connA);
  await addConnection(B, SHOP_B, 'active', connB);
  await t.admin.query(
    `INSERT INTO connection_credentials (connection_id, tenant_id, enc_access_token, master_key_version)
     VALUES ($1,$2,'cipher-b',1)`,
    [connB, B],
  );
});
afterAll(async () => t?.close());

describe('tenant isolation on the connector tables', () => {
  it('tenant A sees only its own connection, and no tenant sees nothing', async () => {
    const rows = await withTenant(t.app.db, A, (tx) => tx.select().from(connections));
    expect(rows.map((r) => r.id)).toEqual([connA]);
    expect(await t.app.db.select().from(connections)).toEqual([]);
  });

  it("tenant A cannot change or delete tenant B's rows", async () => {
    const changed = await withTenant(t.app.db, A, (tx) =>
      tx.update(connections).set({ status: 'paused' }).where(eq(connections.id, connB)).returning(),
    );
    const removed = await withTenant(t.app.db, A, (tx) =>
      tx
        .delete(connectionCredentials)
        .where(eq(connectionCredentials.connectionId, connB))
        .returning({ id: connectionCredentials.connectionId }),
    );
    expect(changed).toEqual([]);
    expect(removed).toEqual([]);
  });

  it('tenant A cannot insert a row for tenant B', async () => {
    const msg = await pgError(
      withTenant(t.app.db, A, (tx) =>
        tx.insert(connections).values({ tenantId: B, provider: 'shopify', accountRef: 'x' }),
      ),
    );
    expect(msg).toMatch(/row-level security/);
  });

  it("a row for tenant A cannot point at tenant B's connection", async () => {
    const msg = await pgError(
      withTenant(t.app.db, A, (tx) =>
        tx.insert(syncState).values({ tenantId: A, connectionId: connB, entity: 'orders' }),
      ),
    );
    expect(msg).toMatch(/foreign key/);
    const sub = await pgError(
      withTenant(t.app.db, A, (tx) =>
        tx.insert(webhookSubscriptions).values({
          tenantId: A,
          connectionId: connB,
          topic: 'orders/create',
          externalId: '1',
          address: 'https://x',
        }),
      ),
    );
    expect(sub).toMatch(/foreign key/);
  });

  it('partitions cannot be read directly to get around RLS', async () => {
    expect(await pgError(t.app.pool.query('SELECT * FROM raw_events_default'))).toMatch(
      /permission denied/,
    );
  });
});

describe('grants', () => {
  it('app_rw can store and replace a token but never read it', async () => {
    const save = (value: string) =>
      withTenant(t.app.db, A, (tx) =>
        tx
          .insert(connectionCredentials)
          .values({
            connectionId: connA,
            tenantId: A,
            encAccessToken: value,
            masterKeyVersion: 1,
          })
          .onConflictDoUpdate({
            target: connectionCredentials.connectionId,
            set: { encAccessToken: value },
          }),
      );
    await save('cipher-1');
    await save('cipher-2');
    const msg = await pgError(
      withTenant(t.app.db, A, (tx) => tx.select().from(connectionCredentials)),
    );
    expect(msg).toMatch(/permission denied/);
    const rows = await withTenant(t.worker.db, A, (tx) => tx.select().from(connectionCredentials));
    expect(rows.map((r) => r.encAccessToken)).toEqual(['cipher-2']);
  });

  it('ingestion_rw cannot read tokens, connections, users or events', async () => {
    for (const table of ['connection_credentials', 'connections', 'users', 'raw_events']) {
      expect(await pgError(t.ingestion.pool.query(`SELECT * FROM ${table}`)), table).toMatch(
        /permission denied/,
      );
    }
  });

  it('relay_rw sees every tenant outbox row and may only mark it published', async () => {
    for (const tenant of [A, B]) {
      await withTenant(t.app.db, tenant, (tx) =>
        tx.insert(outboxEvents).values({
          tenantId: tenant,
          aggregateType: 'test',
          aggregateId: v7(),
          eventType: 'test.relay',
        }),
      );
    }
    const rows = await t.relay.db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.eventType, 'test.relay'))
      .for('update', { skipLocked: true });
    expect(rows.map((r) => r.tenantId).sort()).toEqual([A, B].sort());
    const marked = await t.relay.db
      .update(outboxEvents)
      .set({ publishedAt: new Date() })
      .where(eq(outboxEvents.eventType, 'test.relay'))
      .returning({ id: outboxEvents.id });
    expect(marked).toHaveLength(2);
    expect(await pgError(t.relay.db.update(outboxEvents).set({ eventType: 'x' }))).toMatch(
      /permission denied/,
    );
    expect(await pgError(t.relay.pool.query('SELECT * FROM connections'))).toMatch(
      /permission denied/,
    );
  });

  it('seeds the provider catalogue, read-only for the app', async () => {
    const rows = await t.app.db.select().from(providers);
    expect(rows.filter((p) => p.enabled).map((p) => p.code)).toEqual(['shopify']);
    expect(rows).toHaveLength(5);
    expect(await pgError(t.app.db.update(providers).set({ enabled: true }))).toMatch(
      /permission denied/,
    );
  });
});

describe('one live owner per provider account', () => {
  it('ignores unfinished attempts, rejects a second live one, frees it on disconnect', async () => {
    const shop = 'shared.myshopify.com';
    await addConnection(B, shop, 'connecting');
    await addConnection(A, shop, 'active');
    await expect(
      t.admin.query(
        `UPDATE connections SET status = 'active' WHERE tenant_id = $1 AND account_ref = $2`,
        [B, shop],
      ),
    ).rejects.toThrow(/connections_live_account_uq/);
    await t.admin.query(
      `UPDATE connections SET status = 'disconnected' WHERE tenant_id = $1 AND account_ref = $2`,
      [A, shop],
    );
    await t.admin.query(
      `UPDATE connections SET status = 'active' WHERE tenant_id = $1 AND account_ref = $2`,
      [B, shop],
    );
    expect(await ingestConnection(t.ingestion.db, 'shopify', shop)).toMatchObject({ tenantId: B });
  });

  it('rejects a status outside the list', async () => {
    await expect(addConnection(A, 'bad.myshopify.com', 'Active')).rejects.toThrow(
      /connections_status_check/,
    );
  });
});

describe('ingest_connection', () => {
  it('returns the owner, and nothing for unknown, unfinished or disconnected accounts', async () => {
    expect(await ingestConnection(t.ingestion.db, 'shopify', SHOP_A)).toEqual({
      tenantId: A,
      connectionId: connA,
    });
    expect(await ingestConnection(t.ingestion.db, 'shopify', 'nope.myshopify.com')).toBeNull();
    expect(await ingestConnection(t.ingestion.db, 'stripe', SHOP_A)).toBeNull();
    await addConnection(A, 'half.myshopify.com', 'connecting');
    await addConnection(A, 'gone.myshopify.com', 'disconnected');
    expect(await ingestConnection(t.ingestion.db, 'shopify', 'half.myshopify.com')).toBeNull();
    expect(await ingestConnection(t.ingestion.db, 'shopify', 'gone.myshopify.com')).toBeNull();
  });

  it('keeps receiving for a suspended company but not a deleted one', async () => {
    const setStatus = (s: string) =>
      t.admin.query(`UPDATE tenants SET status = $1 WHERE id = $2`, [s, A]);
    await setStatus('suspended');
    expect(await ingestConnection(t.ingestion.db, 'shopify', SHOP_A)).not.toBeNull();
    await setStatus('deleted');
    expect(await ingestConnection(t.ingestion.db, 'shopify', SHOP_A)).toBeNull();
    await setStatus('trial');
  });

  it('is not executable by app_rw', async () => {
    expect(await pgError(ingestConnection(t.app.db, 'shopify', SHOP_A))).toMatch(
      /permission denied/,
    );
  });
});

describe('connections_missing_webhooks', () => {
  const ADDRESS = 'https://hooks.example/webhooks/shopify';
  const found = async () =>
    (await connectionsMissingWebhooks(t.worker.db, 'shopify', ADDRESS)).map((r) => r.connectionId);

  it('finds active connections of every company until they have a live subscription here', async () => {
    const [a, b, off] = [v7(), v7(), v7()];
    await addConnection(A, 'sweep-a.myshopify.com', 'active', a);
    await addConnection(B, 'sweep-b.myshopify.com', 'active', b);
    await addConnection(B, 'sweep-off.myshopify.com', 'needs_reauth', off);
    expect(await found()).toEqual(expect.arrayContaining([a, b]));
    expect(await found()).not.toContain(off);

    const subscribe = (address: string) =>
      t.admin.query(
        `INSERT INTO webhook_subscriptions (id, tenant_id, connection_id, topic, external_id, address)
         VALUES ($1, $2, $3, 'orders/create', '1', $4)
         ON CONFLICT (connection_id, topic) DO UPDATE SET address = excluded.address`,
        [v7(), A, a, address],
      );
    await subscribe('https://old.example/webhooks/shopify');
    expect(await found()).toContain(a);
    await subscribe(ADDRESS);
    expect(await found()).not.toContain(a);
    expect(await found()).toContain(b);
  });

  it('is only executable by worker_rw', async () => {
    for (const role of [t.app, t.ingestion, t.relay]) {
      expect(await pgError(connectionsMissingWebhooks(role.db, 'shopify', ADDRESS))).toMatch(
        /permission denied/,
      );
    }
  });
});

describe('duplicate check', () => {
  const stored = (eventId: string) => count('raw_events WHERE provider_event_id = $1', [eventId]);

  it('stores a replayed event once', async () => {
    expect(await ingest('evt-replay')).toBe(true);
    expect(await ingest('evt-replay')).toBe(false);
    expect(await stored('evt-replay')).toBe(1);
  });

  it('stores concurrent copies once', async () => {
    const results = await Promise.all(Array.from({ length: 4 }, () => ingest('evt-race')));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await stored('evt-race')).toBe(1);
  });

  it('catches a retry that arrives in the next month', async () => {
    const month = new Date();
    month.setUTCDate(1);
    month.setUTCMonth(month.getUTCMonth() + 1);
    month.setUTCHours(0, 0, 0, 0);
    expect(await ingest('evt-month', { receivedAt: new Date(month.getTime() - 60_000) })).toBe(
      true,
    );
    expect(await ingest('evt-month', { receivedAt: new Date(month.getTime() + 60_000) })).toBe(
      false,
    );
    expect(await stored('evt-month')).toBe(1);
  });

  it('rolls the receipt back with the rest, so the retry is accepted', async () => {
    await expect(ingest('evt-fail', { failAfterReceipt: true })).rejects.toThrow('boom');
    expect(await count('webhook_receipts WHERE provider_event_id = $1', ['evt-fail'])).toBe(0);
    expect(await ingest('evt-fail')).toBe(true);
  });

  it('prunes only receipts older than 30 days, and only worker_rw may', async () => {
    await t.admin.query(
      `INSERT INTO webhook_receipts (provider, account_ref, provider_event_id, tenant_id, received_at)
       VALUES ('shopify',$1,'old',$3, now() - interval '31 days'),
              ('shopify',$2,'recent',$4, now() - interval '29 days')`,
      [SHOP_A, SHOP_B, A, B],
    );
    expect(await pgError(pruneWebhookReceipts(t.app.db))).toMatch(/permission denied/);
    expect(await pruneWebhookReceipts(t.worker.db)).toBe(1);
    expect(await count(`webhook_receipts WHERE provider_event_id IN ('old','recent')`)).toBe(1);
  });
});

describe('raw_events partitions', () => {
  it('has a default plus 13 months, and routes a row to its month', async () => {
    expect(await count(`pg_inherits WHERE inhparent = 'raw_events'::regclass`)).toBe(14);
    await ingest('evt-part');
    const { rows } = await t.admin.query<{ part: string }>(
      `SELECT tableoid::regclass::text AS part FROM raw_events WHERE provider_event_id = 'evt-part'`,
    );
    expect(rows[0]!.part).toMatch(/^raw_events_\d{4}_\d{2}$/);
  });
});

describe('partition boundaries', () => {
  it.each(['raw_events', 'audit'])(
    '%s months start at UTC midnight whatever the session time zone',
    async (prefix) => {
      const table = prefix === 'audit' ? 'audit_logs' : prefix;
      const client = await t.admin.connect();
      try {
        await client.query(`SET timezone = 'Asia/Kolkata'`);
        // The first month after the pre-created window, so a shifted boundary would overlap.
        await client.query(
          `SELECT ${prefix}_create_partition((date_trunc('month', now() AT TIME ZONE 'UTC') + interval '13 months')::date)`,
        );
        await client.query(`SET timezone = 'UTC'`);
        const { rows } = await client.query<{ bound: string }>(
          `SELECT pg_get_expr(c.relpartbound, c.oid) AS bound
           FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
           WHERE i.inhparent = $1::regclass AND c.relname <> $1 || '_default'`,
          [table],
        );
        expect(rows).toHaveLength(14);
        for (const r of rows) expect(r.bound).toMatch(/-01 00:00:00\+00'.*-01 00:00:00\+00'/);
      } finally {
        await client.query('RESET timezone');
        client.release();
      }
    },
  );
});

describe('oauth_states', () => {
  it('is visible only to its own company, cannot be changed, and only the api can use it', async () => {
    const user = v7();
    await t.admin.query(`INSERT INTO users (id, name, email) VALUES ($1,'U','oauth-state@x.io')`, [
      user,
    ]);
    const row = {
      stateHash: 'hash-1',
      tenantId: A,
      userId: user,
      provider: 'shopify',
      expiresAt: new Date(Date.now() + 60_000),
    };
    await withTenant(t.app.db, A, (tx) => tx.insert(oauthStates).values(row));

    expect(await withTenant(t.app.db, B, (tx) => tx.delete(oauthStates).returning())).toEqual([]);
    expect(
      await pgError(
        withTenant(t.app.db, B, (tx) =>
          tx.insert(oauthStates).values({ ...row, stateHash: 'hash-2' }),
        ),
      ),
    ).toMatch(/row-level security/);
    expect(
      await pgError(withTenant(t.app.db, A, (tx) => tx.update(oauthStates).set({ userId: user }))),
    ).toMatch(/permission denied/);
    expect(
      await pgError(withTenant(t.worker.db, A, (tx) => tx.select().from(oauthStates))),
    ).toMatch(/permission denied/);
    expect(await withTenant(t.app.db, A, (tx) => tx.delete(oauthStates).returning())).toHaveLength(
      1,
    );
  });
});
