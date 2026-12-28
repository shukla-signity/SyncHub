import { describe, expect, it } from 'vitest';
import { DEFAULT_BACKOFF, backoffDelay, decideRetry } from './backoff';
import { ConnectorError, type ErrorKind } from './errors';

const almostOne = () => 0.999_999;
const zero = () => 0;
const err = (kind: ErrorKind, retryAfterMs?: number) =>
  new ConnectorError({ kind, message: kind, retryAfterMs });

describe('backoffDelay', () => {
  it('ceiling doubles per attempt: 500, 1000, 2000, 4000…', () => {
    const ceilings = [1, 2, 3, 4].map((n) => backoffDelay(n, DEFAULT_BACKOFF, almostOne) + 1);
    expect(ceilings).toEqual([500, 1000, 2000, 4000]);
  });

  it('never exceeds the cap, even for absurd attempt numbers', () => {
    for (const n of [8, 20, 100, 5000]) {
      expect(backoffDelay(n, DEFAULT_BACKOFF, almostOne)).toBeLessThan(DEFAULT_BACKOFF.capMs);
    }
  });

  it('full jitter: the floor is 0', () => {
    expect(backoffDelay(5, DEFAULT_BACKOFF, zero)).toBe(0);
  });

  it('spreads real random delays across the range', () => {
    const seen = new Set(Array.from({ length: 50 }, () => backoffDelay(6)));
    expect(seen.size).toBeGreaterThan(10);
  });

  it.each([0, -1, 1.5, Number.NaN])('rejects attempt %s', (n) => {
    expect(() => backoffDelay(n)).toThrow(RangeError);
  });
});

describe('decideRetry', () => {
  it.each(['auth', 'permanent'] as const)('never retries %s', (kind) => {
    expect(decideRetry(err(kind), 1)).toEqual({ retry: false, reason: kind });
  });

  it('retries retryable errors with a jittered delay', () => {
    expect(decideRetry(err('retryable'), 3, DEFAULT_BACKOFF, () => 0.5)).toEqual({
      retry: true,
      delayMs: 1000,
    });
  });

  it('stops retryable errors at maxAttempts (8)', () => {
    expect(decideRetry(err('retryable'), 7).retry).toBe(true);
    expect(decideRetry(err('retryable'), 8)).toEqual({ retry: false, reason: 'max_attempts' });
  });

  it('uses Retry-After over computed backoff', () => {
    expect(decideRetry(err('rate_limited', 7000), 1)).toEqual({ retry: true, delayMs: 7000 });
  });

  it('falls back to backoff for a 429 without Retry-After', () => {
    expect(decideRetry(err('rate_limited'), 2, DEFAULT_BACKOFF, zero)).toEqual({
      retry: true,
      delayMs: 0,
    });
  });

  it('gives rate_limited a longer budget (16) than retryable (8)', () => {
    expect(decideRetry(err('rate_limited'), 8).retry).toBe(true);
    expect(decideRetry(err('rate_limited'), 16)).toEqual({ retry: false, reason: 'max_attempts' });
  });
});
