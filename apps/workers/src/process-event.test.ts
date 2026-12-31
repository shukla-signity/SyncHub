import { ConnectorError } from '@synchub/connector-sdk';
import { createLogger } from '@synchub/observability';
import { UnrecoverableError } from 'bullmq';
import { describe, expect, it } from 'vitest';
import type { WorkerDeps } from './deps';
import { toConnectorError } from './errors';
import { processEvent, retryDelay } from './process-event';

const logger = createLogger({ service: 't', version: '0', env: 'test', level: 'silent' });
const ID = '0197f000-0000-7000-8000-000000000001';
const event = {
  eventId: ID,
  tenantId: ID,
  type: 'connection.activated',
  aggregateType: 'connection',
  aggregateId: ID,
  payload: {},
};
/** The database handle is the first thing the handler touches, so this decides how it fails. */
const depsFailingWith = (err: unknown) =>
  ({
    logger,
    connectors: new Map(),
    db: {
      transaction: async () => {
        throw err;
      },
    },
  }) as unknown as WorkerDeps;
const run = (data: unknown, err: unknown = new Error('unused'), attemptsMade = 0) =>
  processEvent(depsFailingWith(err), { id: '1', data, attemptsMade });
const error = (kind: ConnectorError['kind'], retryAfterMs?: number) =>
  new ConnectorError({ kind, message: kind, retryAfterMs });

describe('processEvent', () => {
  it('never retries a malformed event, and does not repeat its values', async () => {
    const failure = await run({ ...event, tenantId: 'secret-value' }).catch((e: Error) => e);
    expect(failure).toBeInstanceOf(UnrecoverableError);
    expect((failure as Error).message).toBe('Invalid domain event: tenantId');
  });

  it('completes events nobody handles', async () => {
    await expect(run({ ...event, type: 'order.created' })).resolves.toBeUndefined();
    await expect(run({ ...event, type: 'toString' })).resolves.toBeUndefined();
  });

  it('retries temporary failures up to the limit and stops at once for the others', async () => {
    await expect(run(event, error('retryable'))).rejects.toMatchObject({ kind: 'retryable' });
    await expect(run(event, error('retryable'), 7)).rejects.toBeInstanceOf(UnrecoverableError);
    await expect(run(event, error('rate_limited'), 7)).rejects.toMatchObject({
      kind: 'rate_limited',
    });
    await expect(run(event, error('auth'))).rejects.toBeInstanceOf(UnrecoverableError);
    await expect(run(event, error('permanent'))).rejects.toBeInstanceOf(UnrecoverableError);
  });
});

describe('retryDelay', () => {
  it('uses the provider’s wait when it gave one, and stops when retrying is pointless', () => {
    expect(retryDelay(1, 'custom', error('rate_limited', 4000))).toBe(4000);
    expect(retryDelay(1, 'custom', error('retryable'))).toBeLessThan(500);
    expect(retryDelay(8, 'custom', error('retryable'))).toBe(-1);
    expect(retryDelay(1, 'custom', error('auth'))).toBe(-1);
  });
});

describe('toConnectorError', () => {
  it('drops the query and its parameters from a database error', () => {
    const err = Object.assign(new Error('Failed query: update … params: ciphertext'), {
      query: 'update …',
      params: ['ciphertext'],
      cause: Object.assign(new Error('timeout'), { code: '57014' }),
    });
    const safe = toConnectorError(err, () => error('permanent'));
    expect(safe).toMatchObject({ kind: 'retryable', code: 'database_error' });
    expect(JSON.stringify(safe)).not.toContain('ciphertext');
  });
});
