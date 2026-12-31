import { classifyUnknown, decideRetry } from '@synchub/connector-sdk';
import { withContext } from '@synchub/observability';
import { type DomainEvent, domainEventSchema } from '@synchub/queue';
import { type Job, UnrecoverableError } from 'bullmq';
import type { WorkerDeps } from './deps';
import { toConnectorError } from './errors';
import { setupConnection } from './handlers/setup-connection';

type Handler = (deps: WorkerDeps, event: DomainEvent) => Promise<void>;

const HANDLERS: Readonly<Record<string, Handler>> = {
  'connection.activated': setupConnection,
};

/** Runs the handler for one domain event and turns failures into "retry" or "stop". */
export async function processEvent(
  deps: WorkerDeps,
  job: Pick<Job, 'id' | 'data' | 'attemptsMade'>,
): Promise<void> {
  const parsed = domainEventSchema.safeParse(job.data);
  // Field names only: the values are not ours to trust or log.
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new UnrecoverableError(`Invalid domain event: ${fields}`);
  }
  const event = parsed.data;
  const attempt = job.attemptsMade + 1;
  const logger = withContext(deps.logger, {
    job_id: job.id,
    event_id: event.eventId,
    tenant_id: event.tenantId,
    ...(event.aggregateType === 'connection' ? { connection_id: event.aggregateId } : {}),
    attempt,
  });

  const handler = Object.hasOwn(HANDLERS, event.type) ? HANDLERS[event.type] : undefined;
  if (!handler) {
    logger.info({ type: event.type }, 'no handler for this event');
    return;
  }
  try {
    await handler({ ...deps, logger }, event);
  } catch (err) {
    const failure = toConnectorError(err);
    const decision = decideRetry(failure, attempt);
    logger.warn({ type: event.type, retry: decision.retry, failure }, 'event handling failed');
    throw decision.retry ? failure : new UnrecoverableError(failure.message);
  }
}

/** BullMQ calls this between attempts. -1 means stop. */
export function retryDelay(attemptsMade: number, _type?: string, err?: Error): number {
  const decision = decideRetry(classifyUnknown(err), attemptsMade);
  return decision.retry ? decision.delayMs : -1;
}
