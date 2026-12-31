import { connectionsMissingWebhooks } from '@synchub/db';
import { type DomainEventJob, domainEventJob } from '@synchub/queue';
import { webhookAddress, type WorkerDeps } from './deps';

export const SWEEP_JOB = 'webhook-setup-sweep';
export const SWEEP_INTERVAL_MS = 15 * 60_000;

/**
 * Queues webhook setup for active connections that have none at the current address. It covers
 * stores connected before INGESTION_PUBLIC_URL was set, setups that ran out of retries, and jobs
 * that Redis lost. The work is the same job a new connection gets.
 */
export async function sweepMissingWebhooks(
  deps: Pick<WorkerDeps, 'db' | 'connectors' | 'ingestionUrl' | 'logger'>,
  queue: { addBulk(jobs: DomainEventJob[]): Promise<unknown> },
  now = Date.now(),
): Promise<number> {
  if (!deps.ingestionUrl) return 0;
  // BullMQ ignores a job id it still remembers, so every sweep needs its own.
  const window = Math.floor(now / SWEEP_INTERVAL_MS);
  let queued = 0;
  for (const provider of deps.connectors.keys()) {
    const missing = await connectionsMissingWebhooks(
      deps.db,
      provider,
      webhookAddress(deps.ingestionUrl, provider),
    );
    if (missing.length === 0) continue;
    await queue.addBulk(
      missing.map(({ tenantId, connectionId }) =>
        domainEventJob({
          eventId: `sweep-${window}-${connectionId}`,
          tenantId,
          type: 'connection.activated',
          aggregateType: 'connection',
          aggregateId: connectionId,
          payload: { provider },
        }),
      ),
    );
    queued += missing.length;
  }
  if (queued > 0) deps.logger.info({ count: queued }, 'webhook setup queued by the sweep');
  return queued;
}
