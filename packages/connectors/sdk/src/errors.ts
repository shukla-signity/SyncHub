import { redact, toSafeCause, type SafeCause } from './redact';

/**
 * What a worker should do with a failure.
 * - retryable:    transient (5xx, network). Retry with backoff.
 * - rate_limited: 429 / quota. Wait (Retry-After if given), then retry.
 * - auth:         401/403, revoked or expired token. Stop; mark the connection needs_reauth.
 * - permanent:    bad request, not found, invalid payload. Stop; send to the DLQ.
 */
export const ERROR_KINDS = ['retryable', 'rate_limited', 'auth', 'permanent'] as const;
export type ErrorKind = (typeof ERROR_KINDS)[number];

export interface ConnectorErrorOptions {
  kind: ErrorKind;
  message: string;
  provider?: string;
  httpStatus?: number;
  retryAfterMs?: number;
  /** Short machine code, e.g. 'http_429', 'ECONNRESET', 'unknown'. */
  code?: string;
  cause?: unknown;
}

export class ConnectorError extends Error {
  override readonly name = 'ConnectorError';
  readonly kind: ErrorKind;
  readonly provider?: string;
  readonly httpStatus?: number;
  readonly retryAfterMs?: number;
  readonly code?: string;
  /** Redacted summary of what went wrong underneath; never the raw object. */
  override readonly cause?: SafeCause;

  constructor(opts: ConnectorErrorOptions) {
    super(redact(opts.message));
    this.kind = opts.kind;
    this.provider = opts.provider;
    this.httpStatus = opts.httpStatus;
    this.retryAfterMs = opts.retryAfterMs;
    this.code = opts.code;
    this.cause = toSafeCause(opts.cause);
  }

  /** Shape for logs, the DLQ and sync_runs.error: no stack, nothing secret. */
  toJSON() {
    return {
      name: this.name,
      kind: this.kind,
      message: this.message,
      provider: this.provider,
      httpStatus: this.httpStatus,
      retryAfterMs: this.retryAfterMs,
      code: this.code,
      cause: this.cause,
    };
  }
}

/**
 * Works across package copies (instanceof can fail when two builds of the SDK are loaded),
 * so it also accepts any Error named ConnectorError with a valid kind.
 */
export function isConnectorError(err: unknown): err is ConnectorError {
  if (err instanceof ConnectorError) return true;
  return (
    err instanceof Error &&
    err.name === 'ConnectorError' &&
    (ERROR_KINDS as readonly string[]).includes((err as { kind?: unknown }).kind as string)
  );
}
