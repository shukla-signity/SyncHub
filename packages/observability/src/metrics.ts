import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from 'prom-client';

/**
 * Labels that must never be used on metrics: unbounded values explode Prometheus series.
 * Per-tenant analysis belongs in logs or the analytics store.
 */
const FORBIDDEN_LABELS = new Set(['tenant_id', 'user_id', 'customer_id', 'job_id', 'event_id']);

function assertLabels(labels: readonly string[]): void {
  for (const l of labels) {
    if (FORBIDDEN_LABELS.has(l)) {
      throw new Error(`Metric label "${l}" has unbounded cardinality; log it instead`);
    }
  }
}

export interface Metrics {
  registry: Registry;
  counter<L extends string>(name: string, help: string, labels?: readonly L[]): Counter<L>;
  gauge<L extends string>(name: string, help: string, labels?: readonly L[]): Gauge<L>;
  histogram<L extends string>(
    name: string,
    help: string,
    labels?: readonly L[],
    buckets?: number[],
  ): Histogram<L>;
}

export function createMetrics(opts: { service: string; defaultMetrics?: boolean }): Metrics {
  const registry = new Registry();
  registry.setDefaultLabels({ service: opts.service });
  if (opts.defaultMetrics !== false) collectDefaultMetrics({ register: registry });

  return {
    registry,
    counter(name, help, labels = []) {
      assertLabels(labels);
      return new Counter({ name, help, labelNames: labels, registers: [registry] });
    },
    gauge(name, help, labels = []) {
      assertLabels(labels);
      return new Gauge({ name, help, labelNames: labels, registers: [registry] });
    },
    histogram(name, help, labels = [], buckets) {
      assertLabels(labels);
      return new Histogram({
        name,
        help,
        labelNames: labels,
        registers: [registry],
        ...(buckets ? { buckets } : {}),
      });
    },
  };
}

export type { Counter, Gauge, Histogram, Registry } from 'prom-client';
