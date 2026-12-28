import { describe, expect, it } from 'vitest';
import { classifyHttpError, classifyUnknown, kindForStatus } from './classify';
import { ConnectorError } from './errors';

describe('kindForStatus', () => {
  it.each([
    [400, 'permanent'],
    [401, 'auth'],
    [403, 'auth'],
    [404, 'permanent'],
    [408, 'retryable'],
    [409, 'permanent'],
    [422, 'permanent'],
    [425, 'retryable'],
    [429, 'rate_limited'],
    [500, 'retryable'],
    [502, 'retryable'],
    [503, 'retryable'],
    [599, 'retryable'],
  ] as const)('%i -> %s', (status, kind) => {
    expect(kindForStatus(status)).toBe(kind);
  });

  it.each([200, 204, 302, 399, 600, 429.5, Number.NaN])('rejects non-error status %s', (s) => {
    expect(() => kindForStatus(s)).toThrow(RangeError);
  });
});

describe('classifyHttpError', () => {
  it('reads Retry-After on a 429 from a plain object, any header case', () => {
    const err = classifyHttpError({ status: 429, headers: { 'Retry-After': '2.0' } });
    expect(err.kind).toBe('rate_limited');
    expect(err.retryAfterMs).toBe(2000);
    expect(err.code).toBe('http_429');
  });

  it('reads Retry-After from a fetch Headers object', () => {
    const err = classifyHttpError({ status: 429, headers: new Headers({ 'retry-after': '5' }) });
    expect(err.retryAfterMs).toBe(5000);
  });

  it('keeps a 429 without Retry-After as rate_limited with no delay hint', () => {
    const err = classifyHttpError({ status: 429 });
    expect(err.kind).toBe('rate_limited');
    expect(err.retryAfterMs).toBeUndefined();
  });

  it('honours Retry-After on a 503 too', () => {
    expect(classifyHttpError({ status: 503, headers: { 'retry-after': '3' } }).retryAfterMs).toBe(
      3000,
    );
  });

  it('ignores Retry-After on other statuses', () => {
    expect(
      classifyHttpError({ status: 500, headers: { 'retry-after': '3' } }).retryAfterMs,
    ).toBeUndefined();
  });
});

describe('classifyUnknown', () => {
  it('returns an existing ConnectorError unchanged (no double classification)', () => {
    const inner = new ConnectorError({ kind: 'auth', message: 'revoked' });
    expect(classifyUnknown(inner)).toBe(inner);
  });

  it.each([
    [{ status: 404 }, 'permanent'],
    [{ statusCode: 401 }, 'auth'],
    [{ response: { status: 502 } }, 'retryable'],
  ])('uses a status found on %j', (shape, kind) => {
    expect(classifyUnknown(shape).kind).toBe(kind);
  });

  it('reads response headers for Retry-After (axios-like shape)', () => {
    const err = classifyUnknown({ response: { status: 429, headers: { 'retry-after': '1' } } });
    expect(err.retryAfterMs).toBe(1000);
  });

  it.each(['ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_SOCKET'])(
    'treats network code %s as retryable',
    (code) => {
      const e = Object.assign(new Error('socket'), { code });
      const out = classifyUnknown(e, 'shopify');
      expect(out.kind).toBe('retryable');
      expect(out.code).toBe(code);
      expect(out.provider).toBe('shopify');
    },
  );

  it('finds the code inside a fetch "fetch failed" TypeError cause', () => {
    const e = new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
    expect(classifyUnknown(e).code).toBe('ECONNREFUSED');
  });

  it.each(['AbortError', 'TimeoutError'])('treats %s as a retryable timeout', (name) => {
    const e = new Error('aborted');
    e.name = name;
    expect(classifyUnknown(e)).toMatchObject({ kind: 'retryable', code: 'timeout' });
  });

  it.each([null, undefined, 'boom', 42, { weird: true }, new TypeError('x is undefined')])(
    'defaults unknown shape %j to retryable/unknown',
    (value) => {
      expect(classifyUnknown(value)).toMatchObject({ kind: 'retryable', code: 'unknown' });
    },
  );

  it('ignores a status outside 400-599', () => {
    expect(classifyUnknown({ status: 200 }).code).toBe('unknown');
  });
});
