import { createMetrics, type Histogram, type Metrics } from '@synchub/observability';

export const METRICS = Symbol('METRICS');

export type ApiMetrics = Metrics & {
  httpDuration: Histogram<'method' | 'route' | 'status_code'>;
};

export function buildApiMetrics(service: string): ApiMetrics {
  const metrics = createMetrics({ service });
  const httpDuration = metrics.histogram(
    'http_request_duration_seconds',
    'HTTP request duration',
    ['method', 'route', 'status_code'] as const,
    [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  );
  return { ...metrics, httpDuration };
}
