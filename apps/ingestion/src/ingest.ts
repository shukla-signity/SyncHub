import { createHash } from 'node:crypto';
import type { RawEvent } from '@synchub/connector-sdk';
import {
  type Db,
  ingestConnection,
  outboxEvents,
  rawEvents,
  webhookReceipts,
  withTenant,
} from '@synchub/db';
import { type Logger, withContext } from '@synchub/observability';
import { v7 } from 'uuid';
import { rawKey, type RawStore } from './store';

export interface IngestDeps {
  db: Db;
  store: Pick<RawStore, 'put'>;
  logger: Logger;
}

export type IngestResult = 'accepted' | 'duplicate' | 'ignored';

/**
 * Stores one event from a signature-verified webhook. When it returns, the event is safe; when it
 * throws, the provider must send it again. Every step can be repeated: the object has a fixed key
 * and the receipt lets an event in once.
 */
export async function ingestEvent(
  { db, store, logger }: IngestDeps,
  provider: string,
  event: RawEvent,
  body: Buffer,
): Promise<IngestResult> {
  const { accountRef, providerEventId, topic } = event;
  const log = withContext(logger, { provider, event_id: providerEventId, direction: 'in' });

  // Before the store, so nothing is written for a shop nobody owns and nothing needs deleting.
  const owner = await ingestConnection(db, provider, accountRef);
  if (!owner) {
    log.info({ topic, result: 'ignored' }, 'webhook for an account that is not connected');
    return 'ignored';
  }
  const { tenantId, connectionId } = owner;

  const s3Key = rawKey({ provider, ...event });
  await store.put(s3Key, body);

  const result = await withTenant(db, tenantId, async (tx): Promise<IngestResult> => {
    const receipt = await tx
      .insert(webhookReceipts)
      .values({ provider, accountRef, providerEventId, tenantId })
      .onConflictDoNothing({
        target: [
          webhookReceipts.provider,
          webhookReceipts.accountRef,
          webhookReceipts.providerEventId,
        ],
      });
    if (receipt.rowCount === 0) return 'duplicate';

    const id = v7();
    await tx.insert(rawEvents).values({
      id,
      tenantId,
      connectionId,
      provider,
      providerEventId,
      topic,
      s3Key,
      payloadHash: createHash('sha256').update(body).digest('hex'),
    });
    await tx.insert(outboxEvents).values({
      tenantId,
      aggregateType: 'raw_event',
      aggregateId: id,
      eventType: 'raw_event.received',
      payload: { provider, topic, connectionId },
    });
    return 'accepted';
  });
  log.info(
    { tenant_id: tenantId, connection_id: connectionId, topic, result },
    result === 'accepted' ? 'webhook stored' : 'webhook already stored',
  );
  return result;
}
