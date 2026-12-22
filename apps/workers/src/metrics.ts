import { createMetrics } from '@synchub/observability';
import type { Gauge } from 'prom-client';
import { Gauge as PromGauge } from 'prom-client';

export function createWorkerMetrics(service: string) {
  const metrics = createMetrics({ service });
  const jobsProcessed = metrics.counter(
    'jobs_processed_total',
    'Jobs finished, by outcome',
    ['queue', 'status'] as const,
  );
  const jobDuration = metrics.histogram(
    'job_duration_seconds',
    'Job processing time',
    ['queue'] as const,
    [0.01, 0.05, 0.1, 0.5, 1, 5, 15, 60],
  );
  const queueDepth: Gauge<'queue' | 'state'> = new PromGauge({
    name: 'queue_depth',
    help: 'Jobs in a queue by state',
    labelNames: ['queue', 'state'] as const,
    registers: [metrics.registry],
  });
  return { ...metrics, jobsProcessed, jobDuration, queueDepth };
}

export type WorkerMetrics = ReturnType<typeof createWorkerMetrics>;
