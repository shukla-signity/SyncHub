import { describe, expect, it } from 'vitest';
import { domainEventJob, domainEventSchema } from './index';

const event = {
  eventId: '0197f000-0000-7000-8000-000000000001',
  tenantId: '0197f000-0000-7000-8000-000000000002',
  type: 'connection.activated',
  aggregateType: 'connection',
  aggregateId: '0197f000-0000-7000-8000-000000000003',
  payload: { provider: 'shopify' },
};

describe('domain events', () => {
  it('uses the event id as the job id, so a repeated publish is ignored', () => {
    const job = domainEventJob(event);
    expect(job.name).toBe('connection.activated');
    expect(job.opts.jobId).toBe(event.eventId);
    expect(job.opts.attempts).toBe(16);
  });

  it('accepts a valid event and refuses a malformed one', () => {
    expect(domainEventSchema.parse(event)).toEqual(event);
    expect(domainEventSchema.safeParse({ ...event, tenantId: 'x' }).success).toBe(false);
    expect(domainEventSchema.safeParse({ ...event, payload: 'x' }).success).toBe(false);
  });
});
