import { describe, expect, it } from 'vitest';
import { connectorWith, ctx, failure, json } from './testing';

const list = (reply: () => Response) => failure(connectorWith(reply).shopify.webhooks.list(ctx));
const gql = (...codes: (string | undefined)[]) =>
  json({ errors: codes.map((code) => ({ message: 'echo access-1', extensions: { code } })) });

describe('Admin API failures', () => {
  it.each([
    [401, 'auth', 'http_401'],
    [402, 'permanent', 'shop_frozen'],
    [403, 'permanent', 'shop_forbidden'],
    [404, 'permanent', 'http_404'],
    [423, 'retryable', 'shop_locked'],
    [430, 'permanent', 'security_rejection'],
    [429, 'rate_limited', 'http_429'],
    [503, 'retryable', 'http_503'],
  ])('HTTP %i is %s (%s)', async (status, kind, code) => {
    expect(await list(() => json({}, status))).toMatchObject({ kind, code, httpStatus: status });
  });

  it.each([
    ['ACCESS_DENIED', 'auth'],
    ['INTERNAL_SERVER_ERROR', 'retryable'],
    ['SHOP_INACTIVE', 'permanent'],
    ['MAX_COST_EXCEEDED', 'permanent'],
    [undefined, 'permanent'],
  ])('HTTP 200 with %s is %s', async (code, kind) => {
    const err = await list(() => gql(code));
    expect(err.kind).toBe(kind);
    expect(JSON.stringify(err)).not.toContain('access-1');
  });

  it('several errors: the one that needs action wins', async () => {
    expect((await list(() => gql('THROTTLED', 'ACCESS_DENIED'))).kind).toBe('auth');
  });

  it('THROTTLED waits until the bucket holds enough points', async () => {
    const body = {
      errors: [{ extensions: { code: 'THROTTLED' } }],
      extensions: {
        cost: {
          requestedQueryCost: 500,
          throttleStatus: { currentlyAvailable: 100, restoreRate: 100 },
        },
      },
    };
    expect(await list(() => json(body))).toMatchObject({
      kind: 'rate_limited',
      retryAfterMs: 4000,
    });
    expect((await list(() => gql('THROTTLED'))).retryAfterMs).toBe(1000);
  });

  it('a network failure is retryable', async () => {
    const reply = () => {
      throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } });
    };
    expect(await list(reply)).toMatchObject({ kind: 'retryable', code: 'ECONNRESET' });
  });

  it('never sends the token to a host that is not a shop', async () => {
    const { shopify, fetch } = connectorWith(() => json({}));
    const err = await failure(shopify.webhooks.list({ ...ctx, accountRef: 'evil.com' }));
    expect(err.code).toBe('invalid_shop');
    expect(fetch).not.toHaveBeenCalled();
  });
});
