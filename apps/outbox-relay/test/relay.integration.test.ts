import { connect, createServer, type Socket } from 'node:net';
import { setupTestDb, type TestDb } from '@synchub/db/test-utils';
import { DOMAIN_EVENTS_QUEUE, type DomainEventJob } from '@synchub/queue';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { v7 } from 'uuid';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPublisher, type Publisher } from '../src/publisher';
import { publishBatch, readBacklog } from '../src/relay';

let t: TestDb;
let redis: Redis;
let queue: Queue;
let publisher: Publisher;
const prefix = `test-relay-${v7()}`;
const TENANTS = [v7(), v7()];

const addEvents = async (count: number): Promise<string[]> => {
  const ids = Array.from({ length: count }, () => v7());
  for (const [i, id] of ids.entries()) {
    await t.admin.query(
      `INSERT INTO outbox_events (id, tenant_id, aggregate_type, aggregate_id, event_type, payload)
       VALUES ($1, $2, 'connection', $3, 'connection.activated', '{"provider":"shopify"}')`,
      [id, TENANTS[i % 2], v7()],
    );
  }
  return ids;
};
const jobIds = async () => (await queue.getJobs(['waiting'])).map((j) => j.id!).sort();
const unpublished = async () => (await readBacklog(t.relay.db)).pending;

beforeAll(async () => {
  t = await setupTestDb('synchub_test_relay');
  for (const [i, id] of TENANTS.entries()) {
    await t.admin.query(`INSERT INTO tenants (id, name, slug) VALUES ($1, $2, $2)`, [id, `t${i}`]);
  }
  redis = new Redis(t.redisUrl, { maxRetriesPerRequest: null });
  queue = new Queue(DOMAIN_EVENTS_QUEUE, { connection: redis, prefix });
  publisher = createPublisher(t.redisUrl, { prefix });
});
beforeEach(async () => {
  await queue.obliterate({ force: true });
  await t.admin.query('DELETE FROM outbox_events');
});
afterAll(async () => {
  await publisher?.close();
  await queue?.obliterate({ force: true });
  await queue?.close();
  await redis?.quit();
  await t?.close();
});

/** The publisher connects in the background, and refuses to publish until it is ready. */
const publish = (batch = 100) =>
  vi.waitFor(() => publishBatch(t.relay.db, publisher, batch), { timeout: 5000 });

describe('publishBatch', () => {
  it('delivers every company’s events once, oldest first, and marks them', async () => {
    const ids = await addEvents(3);
    expect(await publish(2)).toBe(2);
    expect(await jobIds()).toEqual(ids.slice(0, 2).sort());
    expect(await publish(2)).toBe(1);
    expect(await publish(2)).toBe(0);
    expect(await jobIds()).toEqual([...ids].sort());
    const job = await queue.getJob(ids[0]!);
    expect(job?.data).toMatchObject({
      eventId: ids[0],
      tenantId: TENANTS[0],
      type: 'connection.activated',
      payload: { provider: 'shopify' },
    });
  });

  it('keeps events in Postgres while Redis is unreachable, then delivers them', async () => {
    const ids = await addEvents(2);
    const down = createPublisher('redis://127.0.0.1:1', { prefix });
    await expect(publishBatch(t.relay.db, down, 100)).rejects.toThrow(/not ready/);
    await down.close();
    expect(await unpublished()).toBe(2);
    expect(await publish()).toBe(2);
    expect(await jobIds()).toEqual([...ids].sort());
  });

  it('recovers when Redis starts after the relay, and again after an outage', async () => {
    // A small proxy stands in for Redis, so it can be stopped without touching the dev stack.
    const target = new URL(t.redisUrl);
    const sockets = new Set<Socket>();
    const proxy = createServer((client) => {
      const upstream = connect(Number(target.port), target.hostname);
      for (const s of [client, upstream]) {
        sockets.add(s);
        s.on('error', () => undefined);
      }
      client.pipe(upstream).pipe(client);
    });
    const start = (port: number) => new Promise<void>((r) => proxy.listen(port, '127.0.0.1', r));
    const stop = () =>
      new Promise<void>((r) => {
        proxy.close(() => r());
        for (const s of sockets) s.destroy();
        sockets.clear();
      });
    await start(0);
    const { port } = proxy.address() as { port: number };
    await stop();

    const relay = createPublisher(`redis://127.0.0.1:${port}`, { prefix });
    const deliver = () =>
      vi.waitFor(() => publishBatch(t.relay.db, relay, 100), { timeout: 10_000, interval: 100 });
    try {
      for (let outage = 1; outage <= 2; outage++) {
        await addEvents(1);
        await expect(publishBatch(t.relay.db, relay, 100)).rejects.toThrow();
        expect(await unpublished()).toBe(1);
        await start(port);
        expect(await deliver()).toBe(1);
        expect(await jobIds()).toHaveLength(outage);
        await stop();
      }
    } finally {
      await relay.close();
    }
  });

  it('a crash between publishing and the commit sends again without a second job', async () => {
    const ids = await addEvents(1);
    const crashes: Pick<Publisher, 'publish'> = {
      async publish(jobs: DomainEventJob[]) {
        await vi.waitFor(() => publisher.publish(jobs), { timeout: 5000 });
        throw new Error('crash');
      },
    };
    await expect(publishBatch(t.relay.db, crashes, 100)).rejects.toThrow('crash');
    expect(await jobIds()).toEqual(ids);
    expect(await unpublished()).toBe(1);
    expect(await publish()).toBe(1);
    expect(await jobIds()).toEqual(ids);
  });

  it('two relays at once never take the same event', async () => {
    const ids = await addEvents(6);
    const taken: string[][] = [];
    // Both hold their rows until the other has some too, so the transactions really overlap.
    let both!: () => void;
    const overlap = new Promise<void>((r) => (both = r));
    const slow: Pick<Publisher, 'publish'> = {
      async publish(jobs) {
        taken.push(jobs.map((j) => j.data.eventId));
        if (taken.length === 2) both();
        await overlap;
      },
    };
    const counts = await Promise.all([
      publishBatch(t.relay.db, slow, 3),
      publishBatch(t.relay.db, slow, 3),
    ]);
    expect(counts).toEqual([3, 3]);
    expect(taken.flat().sort()).toEqual([...ids].sort());
    expect(await unpublished()).toBe(0);
  });

  it('reports the backlog and its age', async () => {
    await addEvents(1);
    await t.admin.query(`UPDATE outbox_events SET created_at = now() - interval '2 minutes'`);
    const backlog = await readBacklog(t.relay.db);
    expect(backlog.pending).toBe(1);
    expect(backlog.oldestAgeSeconds).toBeGreaterThan(100);
  });
});
