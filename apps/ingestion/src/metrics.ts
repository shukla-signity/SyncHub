import { createMetrics } from '@synchub/observability';

export function createIngestionMetrics(service: string) {
  const metrics = createMetrics({ service });
  return {
    ...metrics,
    received: metrics.counter('webhooks_received_total', 'Webhook requests, by outcome', [
      'provider',
      'result',
    ] as const),
    duration: metrics.histogram(
      'webhook_duration_seconds',
      'Time to answer a webhook',
      ['provider'] as const,
      [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 3, 5],
    ),
  };
}

export type IngestionMetrics = ReturnType<typeof createIngestionMetrics>;
