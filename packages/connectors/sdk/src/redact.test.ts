import { describe, expect, it } from 'vitest';
import { ConnectorError } from './errors';
import { MAX_MESSAGE_LENGTH, REDACTED, redact, toSafeCause } from './redact';

// Fake values, split so secret scanners do not mistake them for real tokens.
const SECRETS = {
  shopify: 'shpat_' + '0123456789abcdef0123456789abcdef',
  shopifyRefresh: 'shprt_' + '0123456789abcdef0123456789abcdef',
  stripe: 'sk_live_' + '51HxYzAbCdEfGh',
  whsec: 'whsec_AbC123',
  hubspot: 'pat-na1-' + '12345678-1234-1234-1234-123456789abc',
  bearer: 'eyJhbGciOiJIUzI1NiJ9.payload.sig',
};

describe('redact', () => {
  it.each([
    ['Authorization header', `Authorization: Bearer ${SECRETS.bearer}`, SECRETS.bearer],
    ['Shopify token in prose', `token ${SECRETS.shopify} rejected`, SECRETS.shopify],
    ['Shopify refresh token', `got ${SECRETS.shopifyRefresh}`, SECRETS.shopifyRefresh],
    ['Stripe key', `Invalid API Key provided: ${SECRETS.stripe}`, SECRETS.stripe],
    ['Stripe webhook secret', `secret=${SECRETS.whsec}`, SECRETS.whsec],
    ['HubSpot PAT', `using ${SECRETS.hubspot}`, SECRETS.hubspot],
    ['JSON body', '{"access_token":"tok_abc123","scope":"read"}', 'tok_abc123'],
    ['Shopify header dump', 'x-shopify-access-token: raw-tok-999', 'raw-tok-999'],
    ['form body', 'client_secret=cs_42&grant_type=refresh_token&refresh_token=rt_9', 'cs_42'],
    ['OAuth callback URL code', 'GET /callback?code=authcode77&state=st88', 'authcode77'],
    ['OAuth callback URL state', 'GET /callback?code=authcode77&state=st88', 'st88'],
    ['Shopify hmac in URL', '/callback?shop=a.myshopify.com&hmac=deadbeef', 'deadbeef'],
  ])('removes %s', (_label, input, secret) => {
    const out = redact(input);
    expect(out).not.toContain(secret);
    expect(out).toContain(REDACTED);
  });

  it('leaves harmless text alone', () => {
    const text = 'HTTP 404 Not Found: order 1234 for shop a.myshopify.com, status code 404';
    expect(redact(text)).toBe(text);
  });

  it('truncates huge messages (e.g. an HTML error page)', () => {
    const out = redact('x'.repeat(10_000));
    expect(out.length).toBeLessThan(MAX_MESSAGE_LENGTH + 20);
    expect(out.endsWith('[truncated]')).toBe(true);
  });
});

describe('ConnectorError never carries a secret', () => {
  it('redacts the message at construction', () => {
    const e = new ConnectorError({ kind: 'auth', message: `bad token ${SECRETS.shopify}` });
    expect(e.message).not.toContain(SECRETS.shopify);
  });

  it('replaces the cause with a redacted summary and drops the raw object', () => {
    const raw = Object.assign(new Error(`401 for Bearer ${SECRETS.bearer}`), {
      code: 'E401',
      config: { headers: { Authorization: `Bearer ${SECRETS.bearer}` } },
    });
    const e = new ConnectorError({ kind: 'auth', message: 'auth failed', cause: raw });
    const serialised = JSON.stringify(e);
    expect(serialised).not.toContain(SECRETS.bearer);
    expect(e.cause).toEqual({ name: 'Error', message: `401 for Bearer ${REDACTED}`, code: 'E401' });
  });

  it('handles non-Error causes, including circular objects', () => {
    const circular: Record<string, unknown> = { token: SECRETS.stripe };
    circular.self = circular;
    expect(toSafeCause(`oops ${SECRETS.stripe}`)?.message).not.toContain(SECRETS.stripe);
    expect(toSafeCause(circular)).toMatchObject({ name: 'NonError' });
    expect(toSafeCause({ access_token: 'tok_1' })?.message).not.toContain('tok_1');
    expect(toSafeCause(undefined)).toBeUndefined();
  });

  it('toJSON has no stack', () => {
    const json = new ConnectorError({ kind: 'permanent', message: 'x' }).toJSON();
    expect(json).not.toHaveProperty('stack');
    expect(json.kind).toBe('permanent');
  });
});
