import type { ConnectorError } from './errors';

export interface BackoffOptions {
  /** Delay ceiling for the first retry, before jitter. */
  baseMs: number;
  /** No computed delay is ever above this. */
  capMs: number;
  /** Attempts (including the first) for retryable errors before giving up. */
  maxAttempts: number;
  /**
   * Attempts for rate_limited errors. Higher, because a 429 means "come back later",
   * not "something is broken".
   */
  maxRateLimitedAttempts: number;
}

export const DEFAULT_BACKOFF: Readonly<BackoffOptions> = Object.freeze({
  baseMs: 500,
  capMs: 60_000,
  maxAttempts: 8,
  maxRateLimitedAttempts: 16,
});

/**
 * "Full jitter" exponential backoff: a uniform random delay in [0, min(cap, base·2^(n-1))).
 * Jitter spreads retries out so that many tenants hit by one outage don't all retry at once.
 *
 * @param attempt attempts already made, starting at 1.
 * @param random  injected for deterministic tests; must return a value in [0, 1).
 */
export function backoffDelay(
  attempt: number,
  opts: BackoffOptions = DEFAULT_BACKOFF,
  random: () => number = Math.random,
): number {
  assertAttempt(attempt);
  const ceiling = Math.min(opts.capMs, opts.baseMs * 2 ** (attempt - 1));
  return Math.floor(random() * ceiling);
}

export type RetryDecision =
  | { retry: true; delayMs: number }
  | { retry: false; reason: 'auth' | 'permanent' | 'max_attempts' };

/** Decides whether a failed attempt should be retried and after how long. Pure. */
export function decideRetry(
  err: ConnectorError,
  attempt: number,
  opts: BackoffOptions = DEFAULT_BACKOFF,
  random: () => number = Math.random,
): RetryDecision {
  assertAttempt(attempt);
  if (err.kind === 'auth') return { retry: false, reason: 'auth' };
  if (err.kind === 'permanent') return { retry: false, reason: 'permanent' };

  const limit = err.kind === 'rate_limited' ? opts.maxRateLimitedAttempts : opts.maxAttempts;
  if (attempt >= limit) return { retry: false, reason: 'max_attempts' };

  // The provider told us exactly when to come back; that beats our guess.
  if (err.retryAfterMs !== undefined) return { retry: true, delayMs: err.retryAfterMs };
  return { retry: true, delayMs: backoffDelay(attempt, opts, random) };
}

function assertAttempt(attempt: number): void {
  if (!Number.isInteger(attempt) || attempt < 1) {
    throw new RangeError(`attempt must be an integer >= 1, got ${attempt}`);
  }
}
