import { describe, expect, it } from 'vitest';
import { MAX_RETRY_AFTER_MS, parseRetryAfter } from './retry-after';

const NOW = Date.parse('2026-12-28T10:00:00Z');

describe('parseRetryAfter', () => {
  it.each([
    ['0', 0],
    ['2', 2000],
    ['2.0', 2000],
    [' 1.5 ', 1500],
    ['0.001', 1],
  ])('seconds %j -> %i ms', (value, ms) => {
    expect(parseRetryAfter(value, NOW)).toBe(ms);
  });

  it('parses an HTTP-date in the future', () => {
    expect(parseRetryAfter('Mon, 28 Dec 2026 10:00:30 GMT', NOW)).toBe(30_000);
  });

  it('treats an HTTP-date in the past as "now"', () => {
    expect(parseRetryAfter('Mon, 28 Dec 2026 09:00:00 GMT', NOW)).toBe(0);
  });

  it.each([undefined, null, '', '   ', 'abc', '-5', '+3', '1e3', 'soon', 'Mon, 99 Foo'])(
    'returns undefined for unusable %j',
    (value) => {
      expect(parseRetryAfter(value, NOW)).toBeUndefined();
    },
  );

  it('clamps huge values', () => {
    expect(parseRetryAfter('99999', NOW)).toBe(MAX_RETRY_AFTER_MS);
    expect(parseRetryAfter('Fri, 01 Jan 2100 00:00:00 GMT', NOW)).toBe(MAX_RETRY_AFTER_MS);
  });
});
