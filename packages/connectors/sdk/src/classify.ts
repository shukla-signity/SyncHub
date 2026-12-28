import { ConnectorError, isConnectorError, type ErrorKind } from './errors';
import { parseRetryAfter } from './retry-after';

export type HeaderBag = Headers | Record<string, string | string[] | undefined>;

/** Maps an HTTP error status to a kind. Calling it with a non-error status is a bug. */
export function kindForStatus(status: number): ErrorKind {
  if (!Number.isInteger(status) || status < 400 || status > 599) {
    throw new RangeError(`kindForStatus: ${status} is not an HTTP error status`);
  }
  if (status === 401 || status === 403) return 'auth';
  if (status === 429) return 'rate_limited';
  // 408 Request Timeout and 425 Too Early are 4xx but explicitly safe to retry.
  if (status === 408 || status === 425) return 'retryable';
  if (status >= 500) return 'retryable';
  return 'permanent';
}

export interface HttpErrorInput {
  status: number;
  headers?: HeaderBag;
  message?: string;
  provider?: string;
  cause?: unknown;
  /** Injected for deterministic tests of HTTP-date Retry-After values. */
  now?: number;
}

export function classifyHttpError(input: HttpErrorInput): ConnectorError {
  const kind = kindForStatus(input.status);
  const retryAfterMs =
    kind === 'rate_limited' || input.status === 503
      ? parseRetryAfter(getHeader(input.headers, 'retry-after'), input.now)
      : undefined;
  return new ConnectorError({
    kind,
    message: input.message ?? `HTTP ${input.status}`,
    provider: input.provider,
    httpStatus: input.status,
    retryAfterMs,
    code: `http_${input.status}`,
    cause: input.cause,
  });
}

/** Low-level failures where the request never got a usable answer. Worth retrying. */
export const RETRYABLE_NETWORK_CODES: ReadonlySet<string> = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'ETIMEDOUT',
  'EPIPE',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
]);

/**
 * Classifies anything a connector might throw. Unknown shapes are `retryable`: a transient
 * failure we fail to recognise should not be lost, and the attempt cap in decideRetry stops it
 * looping forever (it ends in the DLQ).
 */
export function classifyUnknown(err: unknown, provider?: string): ConnectorError {
  // Already classified: keep the original decision, never re-classify.
  if (isConnectorError(err)) return err;

  const status = readStatus(err);
  if (status !== undefined) {
    return classifyHttpError({
      status,
      headers: readHeaders(err),
      message: err instanceof Error ? err.message : undefined,
      provider,
      cause: err,
    });
  }

  const code = readCode(err);
  if (code && RETRYABLE_NETWORK_CODES.has(code)) {
    return new ConnectorError({
      kind: 'retryable',
      message: `Network error: ${code}`,
      provider,
      code,
      cause: err,
    });
  }

  if (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError')) {
    return new ConnectorError({
      kind: 'retryable',
      message: 'Request timed out',
      provider,
      code: 'timeout',
      cause: err,
    });
  }

  return new ConnectorError({
    kind: 'retryable',
    message: err instanceof Error ? err.message : 'Unknown connector failure',
    provider,
    code: 'unknown',
    cause: err,
  });
}

export function getHeader(headers: HeaderBag | undefined, name: string): string | undefined {
  if (!headers) return undefined;
  if (typeof Headers !== 'undefined' && headers instanceof Headers) {
    return headers.get(name) ?? undefined;
  }
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== lower) continue;
    return Array.isArray(value) ? value[0] : value;
  }
  return undefined;
}

function readStatus(err: unknown): number | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  const e = err as { status?: unknown; statusCode?: unknown; response?: { status?: unknown } };
  for (const candidate of [e.status, e.statusCode, e.response?.status]) {
    if (typeof candidate === 'number' && candidate >= 400 && candidate <= 599) return candidate;
  }
  return undefined;
}

function readHeaders(err: unknown): HeaderBag | undefined {
  const e = err as { headers?: unknown; response?: { headers?: unknown } };
  const h = e.headers ?? e.response?.headers;
  return typeof h === 'object' && h !== null ? (h as HeaderBag) : undefined;
}

function readCode(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  const e = err as { code?: unknown; cause?: { code?: unknown } };
  // fetch (undici) wraps the socket error: TypeError('fetch failed', { cause: { code } }).
  for (const candidate of [e.code, e.cause?.code]) {
    if (typeof candidate === 'string') return candidate;
  }
  return undefined;
}
