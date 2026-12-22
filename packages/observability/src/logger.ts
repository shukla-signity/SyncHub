import { context, trace } from '@opentelemetry/api';
import pino, { type DestinationStream, type Logger, type LoggerOptions } from 'pino';

/**
 * Paths that must never reach log storage: credentials, tokens and customer PII.
 * `*.x` covers one level of nesting; add explicit deeper paths when needed.
 */
export const REDACT_PATHS = [
  'password',
  '*.password',
  'token',
  '*.token',
  'accessToken',
  '*.accessToken',
  'access_token',
  '*.access_token',
  'refreshToken',
  '*.refreshToken',
  'refresh_token',
  '*.refresh_token',
  'apiKey',
  '*.apiKey',
  'secret',
  '*.secret',
  'clientSecret',
  '*.clientSecret',
  'authorization',
  '*.authorization',
  'cookie',
  '*.cookie',
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-shopify-hmac-sha256"]',
  'req.headers["stripe-signature"]',
  'email',
  '*.email',
  'phone',
  '*.phone',
];

/** Standard context fields. Use these names so logs can be queried across services. */
export interface LogContext {
  tenant_id?: string;
  connection_id?: string;
  provider?: string;
  job_id?: string;
  event_id?: string;
  entity?: string;
  direction?: 'in' | 'out';
  attempt?: number;
}

export interface CreateLoggerOptions {
  service: string;
  version: string;
  env: string;
  level?: LoggerOptions['level'];
}

export function createLogger(opts: CreateLoggerOptions, destination?: DestinationStream): Logger {
  return pino(
    {
      level: opts.level ?? 'info',
      base: { service: opts.service, version: opts.version, env: opts.env },
      timestamp: pino.stdTimeFunctions.isoTime,
      messageKey: 'msg',
      formatters: { level: (label) => ({ level: label }) },
      redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
      // Attach the active trace so logs and traces can be joined in Grafana.
      mixin() {
        const span = trace.getSpan(context.active());
        if (!span) return {};
        const { traceId, spanId } = span.spanContext();
        return { trace_id: traceId, span_id: spanId };
      },
    },
    destination,
  );
}

/** A child logger carrying tenant/job context on every line. */
export function withContext(logger: Logger, ctx: LogContext): Logger {
  return logger.child(ctx);
}

export type { Logger };
