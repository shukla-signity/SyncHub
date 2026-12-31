import { setTimeout as sleep } from 'node:timers/promises';
import { backoffDelay, DEFAULT_BACKOFF } from '@synchub/connector-sdk';
import { asc, type Db, inArray, isNull, outboxEvents, sql } from '@synchub/db';
import { type DomainEvent, domainEventJob } from '@synchub/queue';
import type { Publisher } from './publisher';

/**
 * Publishes one batch of outbox rows and returns how many. Rows are locked, published and marked
 * in one transaction: a crash after publishing but before the commit publishes them again, so an
 * event can arrive twice but is never lost. SKIP LOCKED lets several relays run side by side.
 */
export async function publishBatch(
  db: Db,
  publisher: Pick<Publisher, 'publish'>,
  batchSize: number,
): Promise<number> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(outboxEvents)
      .where(isNull(outboxEvents.publishedAt))
      .orderBy(asc(outboxEvents.createdAt), asc(outboxEvents.id))
      .limit(batchSize)
      .for('update', { skipLocked: true });
    if (rows.length === 0) return 0;

    await publisher.publish(
      rows.map((r) =>
        domainEventJob({
          eventId: r.id,
          tenantId: r.tenantId,
          type: r.eventType,
          aggregateType: r.aggregateType,
          aggregateId: r.aggregateId,
          // Checked by the worker, so one bad row cannot stop the batch here.
          payload: r.payload as DomainEvent['payload'],
        }),
      ),
    );
    await tx
      .update(outboxEvents)
      .set({ publishedAt: sql`now()` })
      .where(
        inArray(
          outboxEvents.id,
          rows.map((r) => r.id),
        ),
      );
    return rows.length;
  });
}

export interface Backlog {
  pending: number;
  oldestAgeSeconds: number;
}

export async function readBacklog(db: Db): Promise<Backlog> {
  const [row] = await db
    .select({
      pending: sql<number>`count(*)::int`,
      oldestAgeSeconds: sql<number>`coalesce(extract(epoch from now() - min(${outboxEvents.createdAt})), 0)::float`,
    })
    .from(outboxEvents)
    .where(isNull(outboxEvents.publishedAt));
  return row!;
}

export interface RelayLoopOptions {
  publishBatch: () => Promise<number>;
  batchSize: number;
  pollIntervalMs: number;
  onPublished?: (count: number) => void;
  onError?: (err: unknown, failures: number) => void;
}

const MAX_ERROR_DELAY_MS = 30_000;

/** Runs until stop(), which waits for the batch in progress. */
export function startRelayLoop(opts: RelayLoopOptions): { stop(): Promise<void> } {
  const abort = new AbortController();

  const run = async () => {
    let failures = 0;
    while (!abort.signal.aborted) {
      let wait = opts.pollIntervalMs;
      try {
        const count = await opts.publishBatch();
        failures = 0;
        if (count > 0) opts.onPublished?.(count);
        if (count >= opts.batchSize) continue; // more is waiting
      } catch (err) {
        failures += 1;
        opts.onError?.(err, failures);
        wait += backoffDelay(failures, { ...DEFAULT_BACKOFF, capMs: MAX_ERROR_DELAY_MS });
      }
      await sleep(wait, undefined, { signal: abort.signal }).catch(() => undefined);
    }
  };
  const done = run();
  return {
    stop: () => {
      abort.abort();
      return done;
    },
  };
}
