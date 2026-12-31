import { randomBytes } from 'node:crypto';
import { ConnectorError, type TokenSet } from '@synchub/connector-sdk';
import { createFakeConnector } from '@synchub/connector-sdk/testing';
import { createKeyring, decrypt, encrypt, tokenAad } from '@synchub/crypto';
import { setupTestDb, type TestDb } from '@synchub/db/test-utils';
import { createLogger } from '@synchub/observability';
import { DOMAIN_EVENTS_QUEUE, domainEventJob, type DomainEventJob } from '@synchub/queue';
import { Queue, QueueEvents, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { v7 } from 'uuid';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkerDeps } from '../src/deps';
import { processEvent, retryDelay } from '../src/process-event';
import { SWEEP_INTERVAL_MS, sweepMissingWebhooks } from '../src/sweep';
import { freshTokens } from '../src/tokens';

const PROVIDER = 'fake';
const ADDRESS = 'https://hooks.example/webhooks/fake';
const A = v7();
const B = v7();
const HOUR = 3_600_000;
const keyring = createKeyring({
  ENCRYPTION_KEYS: `1:${randomBytes(32).toString('base64')}`,
  ENCRYPTION_ACTIVE_KEY_VERSION: '1',
});
const logs: string[] = [];
const logger = createLogger(
  { service: 'workers', version: '0', env: 'test' },
  { write: (line: string) => void logs.push(line) },
);

let t: TestDb;
let fake: ReturnType<typeof createFakeConnector>;
let deps: WorkerDeps;

beforeAll(async () => {
  t = await setupTestDb('synchub_test_workers');
  await t.admin.query(`INSERT INTO providers (code, name, enabled) VALUES ('fake', 'Fake', true)`);
  for (const [id, slug] of [
    [A, 'a'],
    [B, 'b'],
  ]) {
    await t.admin.query(`INSERT INTO tenants (id, name, slug) VALUES ($1, $2, $2)`, [id, slug]);
  }
});
beforeEach(async () => {
  await t.admin.query('DELETE FROM connections');
  fake = createFakeConnector();
  deps = {
    db: t.worker.db,
    keyring,
    connectors: new Map([[PROVIDER, fake]]),
    ingestionUrl: 'https://hooks.example',
    logger,
  };
  logs.length = 0;
});
afterAll(() => t?.close());

async function connect(tenantId: string, opts: { expiresInMs?: number; status?: string } = {}) {
  const id = v7();
  const accountRef = `${id}.fake.example`;
  await t.admin.query(
    `INSERT INTO connections (id, tenant_id, provider, account_ref, status, scopes)
     VALUES ($1, $2, 'fake', $3, $4, '{read_things}')`,
    [id, tenantId, accountRef, opts.status ?? 'active'],
  );
  await t.admin.query(
    `INSERT INTO connection_credentials
       (connection_id, tenant_id, enc_access_token, enc_refresh_token, master_key_version, expires_at)
     VALUES ($1, $2, $3, $4, 1, $5)`,
    [
      id,
      tenantId,
      encrypt(keyring, 'old-access', tokenAad(tenantId, id, 'access_token')),
      encrypt(keyring, 'old-refresh', tokenAad(tenantId, id, 'refresh_token')),
      new Date(Date.now() + (opts.expiresInMs ?? HOUR)),
    ],
  );
  return { tenantId, connectionId: id, accountRef, scopes: ['read_things'] };
}
const eventFor = (tenantId: string, connectionId: string) => ({
  eventId: v7(),
  tenantId,
  type: 'connection.activated',
  aggregateType: 'connection',
  aggregateId: connectionId,
  payload: { provider: PROVIDER },
});
const run = (tenantId: string, connectionId: string) =>
  processEvent(deps, { id: '1', data: eventFor(tenantId, connectionId), attemptsMade: 0 });
const connection = async (id: string) =>
  (await t.admin.query('SELECT status, error_code FROM connections WHERE id = $1', [id])).rows[0];
const subscriptions = async (id: string) =>
  (
    await t.admin.query(
      `SELECT tenant_id, topic, address, external_id, status FROM webhook_subscriptions
       WHERE connection_id = $1 ORDER BY topic`,
      [id],
    )
  ).rows;

/** A provider that rotates both tokens and takes a moment to do it. */
function rotatingRefresh() {
  return vi.spyOn(fake.auth, 'refresh').mockImplementation(async (): Promise<TokenSet> => {
    await new Promise((r) => setTimeout(r, 100));
    return {
      accessToken: 'new-access',
      refreshToken: 'new-refresh',
      expiresAt: new Date(Date.now() + HOUR),
      scopes: ['read_things'],
    };
  });
}

describe('freshTokens', () => {
  it('returns a token that is still valid without calling the provider', async () => {
    const refresh = vi.spyOn(fake.auth, 'refresh');
    const tokens = await freshTokens(deps, fake, await connect(A));
    expect(tokens).toMatchObject({ accessToken: 'old-access', refreshToken: 'old-refresh' });
    expect(refresh).not.toHaveBeenCalled();
  });

  it('two workers with one expiring token refresh it once, and both get the new one', async () => {
    const refresh = rotatingRefresh();
    const conn = await connect(A, { expiresInMs: 60_000 });
    const both = await Promise.all([freshTokens(deps, fake, conn), freshTokens(deps, fake, conn)]);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(both.map((x) => x.accessToken)).toEqual(['new-access', 'new-access']);

    const { rows } = await t.admin.query<{ enc_refresh_token: string }>(
      'SELECT * FROM connection_credentials WHERE connection_id = $1',
      [conn.connectionId],
    );
    const aad = tokenAad(A, conn.connectionId, 'refresh_token');
    expect(decrypt(keyring, rows[0]!.enc_refresh_token, aad)).toBe('new-refresh');
  });

  it('keeps the old tokens when the refresh fails', async () => {
    const conn = await connect(A, { expiresInMs: 0 });
    vi.spyOn(fake.auth, 'refresh').mockRejectedValue(new Error('boom'));
    await expect(freshTokens(deps, fake, conn)).rejects.toThrow('boom');
    vi.spyOn(fake.auth, 'refresh').mockImplementation(async (ctx) => ctx.tokens);
    expect(await freshTokens(deps, fake, conn)).toMatchObject({ refreshToken: 'old-refresh' });
  });

  it('cannot reach another company’s tokens', async () => {
    const conn = await connect(A);
    await expect(freshTokens(deps, fake, { ...conn, tenantId: B })).rejects.toMatchObject({
      code: 'no_credentials',
    });
  });
});

describe('connection.activated', () => {
  it('registers and saves the webhooks, and can run twice', async () => {
    const { connectionId } = await connect(A);
    await run(A, connectionId);
    await run(A, connectionId);
    const rows = await subscriptions(connectionId);
    expect(rows.map((r) => r.topic)).toEqual(['things/create', 'things/update']);
    for (const r of rows) {
      expect(r).toMatchObject({ tenant_id: A, address: ADDRESS, status: 'active' });
    }
    expect(await connection(connectionId)).toEqual({ status: 'active', error_code: null });
  });

  it('registers with the refreshed token, and logs neither old nor new', async () => {
    rotatingRefresh();
    const register = vi.spyOn(fake.webhooks, 'register');
    const { connectionId } = await connect(A, { expiresInMs: 0 });
    await run(A, connectionId);
    expect(register.mock.calls[0]![0].tokens.accessToken).toBe('new-access');
    expect(logs.join('')).toContain('webhooks registered');
    expect(logs.join('')).not.toMatch(/(old|new)-(access|refresh)/);
  });

  it('does nothing without an ingestion address, or for a connection that is not active', async () => {
    const register = vi.spyOn(fake.webhooks, 'register');
    const active = await connect(A);
    deps = { ...deps, ingestionUrl: undefined };
    await run(A, active.connectionId);
    deps = { ...deps, ingestionUrl: 'https://hooks.example' };
    const gone = await connect(A, { status: 'disconnected' });
    await run(A, gone.connectionId);
    await run(A, v7());
    expect(register).not.toHaveBeenCalled();
  });

  it('ignores an event that names another company’s connection', async () => {
    const register = vi.spyOn(fake.webhooks, 'register');
    const { connectionId } = await connect(A);
    await run(B, connectionId);
    expect(register).not.toHaveBeenCalled();
    expect(await subscriptions(connectionId)).toEqual([]);
  });

  it.each([
    ['auth', 'needs_reauth', 'revoked'],
    ['permanent', 'error', 'revoked'],
    ['retryable', 'active', null],
    ['rate_limited', 'active', null],
  ] as const)('a %s failure leaves the connection %s', async (kind, status, errorCode) => {
    vi.spyOn(fake.webhooks, 'register').mockRejectedValue(
      new ConnectorError({ kind, code: 'revoked', message: 'no' }),
    );
    const { connectionId } = await connect(A);
    await expect(run(A, connectionId)).rejects.toThrow('no');
    expect(await connection(connectionId)).toEqual({ status, error_code: errorCode });
    expect(await subscriptions(connectionId)).toEqual([]);
  });

  it('a late failure does not undo a reconnect that happened meanwhile', async () => {
    const { connectionId } = await connect(A);
    vi.spyOn(fake.webhooks, 'register').mockImplementation(async () => {
      await t.admin.query(
        `UPDATE connections SET updated_at = now() + interval '1 second' WHERE id = $1`,
        [connectionId],
      );
      throw new ConnectorError({ kind: 'auth', message: 'old token' });
    });
    await expect(run(A, connectionId)).rejects.toThrow('old token');
    expect(await connection(connectionId)).toEqual({ status: 'active', error_code: null });
  });
});

describe('sweep', () => {
  it('queues only what is missing, for every company, with new ids each time', async () => {
    const done = await connect(A);
    await run(A, done.connectionId);
    const a = await connect(A);
    const b = await connect(B);
    const jobs: DomainEventJob[] = [];
    const queue = { addBulk: async (more: DomainEventJob[]) => jobs.push(...more) };

    expect(await sweepMissingWebhooks(deps, queue, 0)).toBe(2);
    expect(jobs.map((j) => [j.data.tenantId, j.data.aggregateId]).sort()).toEqual(
      [
        [A, a.connectionId],
        [B, b.connectionId],
      ].sort(),
    );
    await sweepMissingWebhooks(deps, queue, SWEEP_INTERVAL_MS);
    expect(new Set(jobs.map((j) => j.opts.jobId)).size).toBe(4);

    for (const j of jobs) await processEvent(deps, { id: '1', data: j.data, attemptsMade: 0 });
    expect(await sweepMissingWebhooks(deps, queue, 0)).toBe(0);
  });

  it('does nothing while webhooks are off', async () => {
    await connect(A);
    const addBulk = vi.fn();
    expect(await sweepMissingWebhooks({ ...deps, ingestionUrl: undefined }, { addBulk })).toBe(0);
    expect(addBulk).not.toHaveBeenCalled();
  });
});

describe('through a real queue', () => {
  it('retries a temporary failure, and stops at once for a permanent one', async () => {
    const prefix = `test-workers-${v7()}`;
    const redis = new Redis(t.redisUrl, { maxRetriesPerRequest: null });
    const queue = new Queue(DOMAIN_EVENTS_QUEUE, { connection: redis, prefix });
    const events = new QueueEvents(DOMAIN_EVENTS_QUEUE, {
      connection: redis.duplicate(),
      prefix,
    });
    const worker = new Worker(DOMAIN_EVENTS_QUEUE, (job) => processEvent(deps, job), {
      connection: redis,
      prefix,
      settings: { backoffStrategy: retryDelay },
    });
    try {
      await events.waitUntilReady();
      const register = vi.spyOn(fake.webhooks, 'register');
      const add = async (connectionId: string) => {
        const { name, data, opts } = domainEventJob(eventFor(A, connectionId));
        return queue.add(name, data, opts);
      };

      register.mockRejectedValueOnce(new ConnectorError({ kind: 'retryable', message: 'busy' }));
      const first = await connect(A);
      await (await add(first.connectionId)).waitUntilFinished(events, 10_000);
      expect(register).toHaveBeenCalledTimes(2);
      expect(await subscriptions(first.connectionId)).toHaveLength(2);

      register.mockRejectedValue(new ConnectorError({ kind: 'permanent', message: 'refused' }));
      const second = await connect(A);
      await expect(
        (await add(second.connectionId)).waitUntilFinished(events, 10_000),
      ).rejects.toThrow('refused');
      expect(register).toHaveBeenCalledTimes(3);
    } finally {
      await worker.close();
      await events.close();
      await queue.obliterate({ force: true });
      await queue.close();
      await redis.quit();
    }
  });
});
