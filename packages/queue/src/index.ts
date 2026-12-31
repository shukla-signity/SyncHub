import { z } from '@synchub/config';
import { DEFAULT_BACKOFF } from '@synchub/connector-sdk';
import type { JobsOptions } from 'bullmq';

/** Every domain event from `outbox_events`, whatever its type. The worker picks the handler. */
export const DOMAIN_EVENTS_QUEUE = 'domain-events';
/** Repeating housekeeping jobs. */
export const MAINTENANCE_QUEUE = 'maintenance';

/** What travels through Redis. Ids only: never tokens or customer data. */
export const domainEventSchema = z.object({
  eventId: z.string().min(1),
  tenantId: z.uuid(),
  type: z.string().min(1),
  aggregateType: z.string().min(1),
  aggregateId: z.uuid(),
  payload: z.record(z.string(), z.unknown()),
});
export type DomainEvent = z.infer<typeof domainEventSchema>;

export interface DomainEventJob {
  name: string;
  data: DomainEvent;
  opts: JobsOptions;
}

/**
 * The job id is the event id, so adding the same event again does nothing while Redis remembers
 * the job. That is not forever: handlers must still be safe to run twice.
 */
export function domainEventJob(event: DomainEvent): DomainEventJob {
  return {
    name: event.type,
    data: event,
    opts: {
      jobId: event.eventId,
      // The upper limit. The worker's decideRetry stops earlier for most errors.
      attempts: DEFAULT_BACKOFF.maxRateLimitedAttempts,
      backoff: { type: 'custom' },
      removeOnComplete: { age: 24 * 3600, count: 10_000 },
      removeOnFail: { age: 7 * 24 * 3600 },
    },
  };
}
