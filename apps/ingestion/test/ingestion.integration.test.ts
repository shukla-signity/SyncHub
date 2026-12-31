import { createHash } from 'node:crypto';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  S3Client,
} from '@aws-sdk/client-s3';
import { createFakeConnector, signFakeWebhook } from '@synchub/connector-sdk/testing';
import { createDb, type DbHandle } from '@synchub/db';
import { dotenv, setupTestDb, type TestDb } from '@synchub/db/test-utils';
import { createLogger } from '@synchub/observability';
import type { FastifyInstance } from 'fastify';
import { v7 } from 'uuid';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createIngestionMetrics } from '../src/metrics';
import { createServer } from '../src/server';
import { createRawStore, type RawStore } from '../src/store';

const BUCKET = 'synchub-raw';
const endpoint = `http://127.0.0.1:${dotenv.OBJECTSTORE_HOST_PORT ?? '8333'}`;
const s3 = (accessKeyId = '', secretAccessKey = '') =>
  new S3Client({
    endpoint,
    region: 'us-east-1',
    forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
  });
const admin = s3(dotenv.OBJECTSTORE_ACCESS_KEY, dotenv.OBJECTSTORE_SECRET_KEY);
const own = s3(dotenv.INGESTION_S3_ACCESS_KEY, dotenv.INGESTION_S3_SECRET_KEY);

let t: TestDb;
let database: DbHandle;
let store: RawStore;
let app: FastifyInstance;
const [A, B] = [v7(), v7()];
// Unique per run, so the shared dev bucket can be cleaned up by prefix.
const run = v7();
const SHOP_A = `a-${run}.fake.example`;
const SHOP_B = `b-${run}.fake.example`;
const GONE = `gone-${run}.fake.example`;
const connections: Record<string, string> = {};

const BODY = '{"id": 12345678901234567890, "note": "x"}';
const send = (eventId: string, shop = SHOP_A, over: Record<string, string> = {}) =>
  app
    .inject({
      method: 'POST',
      url: '/webhooks/fake',
      payload: BODY,
      headers: {
        'content-type': 'application/json',
        'x-fake-event-id': eventId,
        'x-fake-topic': 'things/create',
        'x-fake-account': shop,
        'x-fake-hmac': signFakeWebhook(BODY),
        ...over,
      },
    })
    .then((r) => r.statusCode);
const rows = async (sql: string, params: unknown[] = []) => (await t.admin.query(sql, params)).rows;
const stored = async (eventId: string) => ({
  receipts: (await rows('SELECT * FROM webhook_receipts WHERE provider_event_id = $1', [eventId]))
    .length,
  events: (await rows('SELECT * FROM raw_events WHERE provider_event_id = $1', [eventId])).length,
  outbox: (
    await rows(
      `SELECT o.* FROM outbox_events o JOIN raw_events r ON r.id = o.aggregate_id
       WHERE r.provider_event_id = $1`,
      [eventId],
    )
  ).length,
});
const ONCE = { receipts: 1, events: 1, outbox: 1 };
const NONE = { receipts: 0, events: 0, outbox: 0 };
const keysOf = async (shop: string) =>
  (
    (await admin.send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: `raw/fake/${shop}/` })))
      .Contents ?? []
  ).map((o) => o.Key!);

beforeAll(async () => {
  t = await setupTestDb('synchub_test_ingestion');
  await t.admin.query(`INSERT INTO providers (code, name, enabled) VALUES ('fake','Fake',true)`);
  for (const [id, slug] of [
    [A, 'a'],
    [B, 'b'],
  ]) {
    await t.admin.query(`INSERT INTO tenants (id, name, slug) VALUES ($1, $2, $2)`, [id, slug]);
  }
  for (const [shop, tenant, status] of [
    [SHOP_A, A, 'active'],
    [SHOP_B, B, 'active'],
    [GONE, A, 'disconnected'],
  ] as const) {
    connections[shop] = v7();
    await t.admin.query(
      `INSERT INTO connections (id, tenant_id, provider, account_ref, status, scopes)
       VALUES ($1, $2, 'fake', $3, $4, '{}')`,
      [connections[shop], tenant, shop, status],
    );
  }
  database = createDb(t.ingestionUrl, { max: 2, acquireTimeoutMs: 500 });
  store = createRawStore({
    endpoint,
    region: 'us-east-1',
    bucket: BUCKET,
    accessKeyId: dotenv.INGESTION_S3_ACCESS_KEY ?? '',
    secretAccessKey: dotenv.INGESTION_S3_SECRET_KEY ?? '',
  });
  const fake = createFakeConnector();
  app = createServer({
    db: database.db,
    store,
    logger: createLogger({ service: 'test', version: '0', env: 'test', level: 'fatal' }),
    connectors: new Map([[fake.meta.provider, fake]]),
    metrics: createIngestionMetrics('test'),
    maxBytes: 10_485_760,
    maxInFlight: 50,
  });
});
beforeEach(() => vi.restoreAllMocks());
afterAll(async () => {
  for (const shop of [SHOP_A, SHOP_B, GONE]) {
    for (const Key of await keysOf(shop)) {
      await admin.send(new DeleteObjectCommand({ Bucket: BUCKET, Key }));
    }
  }
  await app?.close();
  await database?.close();
  await t?.close();
});

describe('storing a webhook', () => {
  it('stores the exact payload, one receipt, one event and one outbox row for the owner', async () => {
    expect(await send('evt-ok')).toBe(200);
    expect(await stored('evt-ok')).toEqual(ONCE);

    const [event] = await rows(`SELECT * FROM raw_events WHERE provider_event_id = 'evt-ok'`);
    expect(event).toMatchObject({
      tenant_id: A,
      connection_id: connections[SHOP_A],
      status: 'received',
      payload_hash: createHash('sha256').update(BODY).digest('hex'),
    });
    const object = await admin.send(new GetObjectCommand({ Bucket: BUCKET, Key: event.s3_key }));
    expect(await object.Body!.transformToString()).toBe(BODY);
    const [outbox] = await rows('SELECT * FROM outbox_events WHERE aggregate_id = $1', [event.id]);
    expect(outbox).toMatchObject({
      tenant_id: A,
      event_type: 'raw_event.received',
      payload: { provider: 'fake', topic: 'things/create', connectionId: connections[SHOP_A] },
    });
  });

  it('keeps one event when it is sent again, and when four copies arrive together', async () => {
    expect([await send('evt-again'), await send('evt-again')]).toEqual([200, 200]);
    expect(await stored('evt-again')).toEqual(ONCE);
    const all = await Promise.all(Array.from({ length: 4 }, () => send('evt-race')));
    expect(all).toEqual([200, 200, 200, 200]);
    expect(await stored('evt-race')).toEqual(ONCE);
  });

  it("puts another company's shop in that company only", async () => {
    expect(await send('evt-b', SHOP_B)).toBe(200);
    expect(
      await rows(`SELECT tenant_id FROM raw_events WHERE provider_event_id = 'evt-b'`),
    ).toEqual([{ tenant_id: B }]);
  });

  it('stores nothing for a bad signature, an unknown shop or a disconnected one', async () => {
    expect(await send('evt-bad', SHOP_A, { 'x-fake-hmac': 'wrong' })).toBe(401);
    expect(await send('evt-unknown', `nobody-${run}.fake.example`)).toBe(200);
    expect(await send('evt-gone', GONE)).toBe(200);
    for (const id of ['evt-bad', 'evt-unknown', 'evt-gone']) expect(await stored(id)).toEqual(NONE);
    expect(await keysOf(GONE)).toEqual([]);
    expect((await keysOf(SHOP_A)).some((k) => k.includes('evt-bad'))).toBe(false);
  });
});

describe('failures', () => {
  it('store down: 503 and nothing recorded, then the retry works', async () => {
    vi.spyOn(store, 'put').mockRejectedValueOnce(new Error('store down'));
    expect(await send('evt-s3')).toBe(503);
    expect(await stored('evt-s3')).toEqual(NONE);
    expect(await send('evt-s3')).toBe(200);
    expect(await stored('evt-s3')).toEqual(ONCE);
  });

  it('a transaction that fails after the receipt leaves no receipt behind', async () => {
    await t.admin.query('REVOKE INSERT ON outbox_events FROM ingestion_rw');
    try {
      expect(await send('evt-tx')).toBe(503);
    } finally {
      await t.admin.query('GRANT INSERT ON outbox_events TO ingestion_rw');
    }
    expect(await stored('evt-tx')).toEqual(NONE);
    expect(await send('evt-tx')).toBe(200);
    expect(await stored('evt-tx')).toEqual(ONCE);
  });

  it('a locked table gives a 503 in time, and the pool still works afterwards', async () => {
    const lock = await t.admin.connect();
    try {
      await lock.query('BEGIN; LOCK TABLE raw_events IN ACCESS EXCLUSIVE MODE');
      const start = Date.now();
      // More requests than connections: some wait for the table, the others for the pool.
      const all = await Promise.all(Array.from({ length: 5 }, (_, i) => send(`evt-lock-${i}`)));
      expect(all).toEqual([503, 503, 503, 503, 503]);
      expect(Date.now() - start).toBeLessThan(3500);
    } finally {
      await lock.query('ROLLBACK');
      lock.release();
    }
    expect(await send('evt-lock-0')).toBe(200);
    expect(await stored('evt-lock-0')).toEqual(ONCE);
  });
});

describe('storage key', () => {
  it('can write but cannot read or list', async () => {
    await expect(store.check()).resolves.toBeUndefined();
    const [Key] = await keysOf(SHOP_A);
    await expect(own.send(new GetObjectCommand({ Bucket: BUCKET, Key }))).rejects.toThrow(
      /denied/i,
    );
    await expect(own.send(new ListObjectsV2Command({ Bucket: BUCKET }))).rejects.toThrow(/denied/i);
  });

  it('a store that does not answer fails within its time limit', async () => {
    const { createServer: tcp } = await import('node:net');
    const silent = tcp(() => undefined).listen(0, '127.0.0.1');
    await new Promise((r) => silent.once('listening', r));
    const { port } = silent.address() as { port: number };
    const slow = createRawStore({
      endpoint: `http://127.0.0.1:${port}`,
      region: 'us-east-1',
      bucket: BUCKET,
      accessKeyId: 'k',
      secretAccessKey: 's',
      timeoutMs: 200,
    });
    const start = Date.now();
    await expect(slow.put('k', Buffer.from('{}'))).rejects.toThrow();
    expect(Date.now() - start).toBeLessThan(1500);
    await slow.close();
    silent.close();
  });
});
