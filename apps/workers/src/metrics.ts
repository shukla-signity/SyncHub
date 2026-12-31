import { createMetrics } from '@synchub/observability';

export function createWorkerMetrics(service: string) {
  const metrics = createMetrics({ service });
  return {
    ...metrics,
    jobsProcessed: metrics.counter('jobs_processed_total', 'Jobs finished, by outcome', [
      'queue',
      'status',
    ] as const),
    jobDuration: metrics.histogram(
      'job_duration_seconds',
      'Job processing time',
      ['queue'] as const,
      [0.01, 0.05, 0.1, 0.5, 1, 5, 15, 60],
    ),
    queueDepth: metrics.gauge('queue_depth', 'Jobs in a queue by state', [
      'queue',
      'state',
    ] as const),
  };
}

export type WorkerMetrics = ReturnType<typeof createWorkerMetrics>;
