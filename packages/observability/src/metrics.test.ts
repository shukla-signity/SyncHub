import { describe, expect, it } from 'vitest';
import { createMetrics } from './metrics';

describe('createMetrics', () => {
  it('registers metrics with the service label', async () => {
    const m = createMetrics({ service: 'test', defaultMetrics: false });
    m.counter('jobs_total', 'Jobs', ['status']).inc({ status: 'ok' });
    const text = await m.registry.metrics();
    expect(text).toContain('jobs_total{status="ok",service="test"} 1');
  });

  it('rejects unbounded labels such as tenant_id', () => {
    const m = createMetrics({ service: 'test', defaultMetrics: false });
    expect(() => m.counter('bad_total', 'Bad', ['tenant_id'])).toThrow(/cardinality/);
  });
});
