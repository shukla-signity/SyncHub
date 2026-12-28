import { type Counter, createMetrics, type Histogram, type Metrics } from '@synchub/observability';

export const METRICS = Symbol('METRICS');

export type ApiMetrics = Metrics & {
  httpDuration: Histogram<'method' | 'route' | 'status_code'>;
  /** Requests refused by the auth guard, by reason (never by tenant). */
  authDenied: Counter<'reason'>;
  /** Business events: tenant_created, member_invited, invite_accepted, api_key_created, api_key_revoked... */
  identityEvents: Counter<'event'>;
  /** OAuth connects by provider and outcome: started, connected, or an error code. */
  oauthEvents: Counter<'provider' | 'outcome'>;
};

export function buildApiMetrics(service: string): ApiMetrics {
  const metrics = createMetrics({ service });
  const httpDuration = metrics.histogram(
    'http_request_duration_seconds',
    'HTTP request duration',
    ['method', 'route', 'status_code'] as const,
    [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  );
  const authDenied = metrics.counter('auth_denied_total', 'Requests refused by the auth guard', [
    'reason',
  ] as const);
  const identityEvents = metrics.counter('identity_events_total', 'Identity and tenancy events', [
    'event',
  ] as const);
  const oauthEvents = metrics.counter('oauth_events_total', 'OAuth connect attempts by outcome', [
    'provider',
    'outcome',
  ] as const);
  return { ...metrics, httpDuration, authDenied, identityEvents, oauthEvents };
}
