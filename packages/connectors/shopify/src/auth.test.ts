import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { signCallback } from './auth';
import { connectorWith, ctx, failure, json, SECRET, SHOP } from './testing';

const token = {
  access_token: 'access-2',
  refresh_token: 'refresh-2',
  expires_in: 3600,
  refresh_token_expires_in: 7776000,
  scope: 'write_orders,read_customers,read_products',
};
const sentForm = (init: RequestInit) => Object.fromEntries(init.body as URLSearchParams);

describe('authorize URL', () => {
  const { shopify } = connectorWith(() => json({}));

  it('points at the shop and asks for read scopes only', () => {
    const url = new URL(
      shopify.auth.authorizeUrl({ state: 's1', redirectUri: 'https://x/cb', accountRef: SHOP }),
    );
    expect(url.origin + url.pathname).toBe(`https://${SHOP}/admin/oauth/authorize`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'app-id',
      scope: 'read_orders,read_customers,read_products',
      redirect_uri: 'https://x/cb',
      state: 's1',
    });
  });

  it('refuses a host that is not a shop', () => {
    expect(() =>
      shopify.auth.authorizeUrl({ state: 's', redirectUri: 'r', accountRef: 'evil.com' }),
    ).toThrow(/myshopify/);
  });
});

describe('callback signature', () => {
  const { shopify } = connectorWith(() => json({}));
  const query = { code: 'c', shop: SHOP, state: 's', timestamp: '1', host: 'a b=&' };
  const verify = (q: Record<string, string>, accountRef = SHOP) =>
    shopify.auth.verifyCallback!({ query: q, accountRef });

  it('signs sorted, URL-encoded parameters as hex, like the official library', () => {
    const message = `code=c&host=a%20b%3D%26&shop=${SHOP}&state=s&timestamp=1`;
    const hmac = createHmac('sha256', SECRET).update(message).digest('hex');
    expect(signCallback(query, SECRET)).toBe(hmac);
    expect(verify({ ...query, hmac })).toBe(true);
  });

  it('refuses a changed, added, unsigned or foreign-shop callback', () => {
    const hmac = signCallback(query, SECRET);
    expect(verify({ ...query, hmac, code: 'other' })).toBe(false);
    expect(verify({ ...query, hmac, extra: '1' })).toBe(false);
    expect(verify(query)).toBe(false);
    expect(verify({ ...query, hmac: signCallback(query, 'wrong') })).toBe(false);
    expect(verify({ ...query, hmac }, 'other.myshopify.com')).toBe(false);
  });
});

describe('tokens', () => {
  it('asks for an expiring token and reads expiry, refresh token and implied scopes', async () => {
    const { shopify, fetch } = connectorWith(() => json(token));
    const { tokens, accountRef } = await shopify.auth.exchangeCode({
      code: 'code-1',
      redirectUri: 'r',
      accountRef: SHOP,
    });
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(`https://${SHOP}/admin/oauth/access_token`);
    expect(init!.redirect).toBe('manual');
    expect(sentForm(init!)).toEqual({
      client_id: 'app-id',
      client_secret: SECRET,
      code: 'code-1',
      expiring: '1',
    });
    expect(accountRef).toBe(SHOP);
    expect(tokens).toMatchObject({ accessToken: 'access-2', refreshToken: 'refresh-2' });
    expect(tokens.scopes).toContain('read_orders');
    expect(tokens.expiresAt!.getTime() - Date.now()).toBeGreaterThan(3590_000);
  });

  it('refresh sends the refresh token and returns the rotated one', async () => {
    const { shopify, fetch } = connectorWith(() => json(token));
    const next = await shopify.auth.refresh(ctx);
    expect(sentForm(fetch.mock.calls[0]![1]!)).toMatchObject({
      grant_type: 'refresh_token',
      refresh_token: 'refresh-1',
    });
    expect(next.refreshToken).toBe('refresh-2');
  });

  it.each([
    ['invalid_grant', () => json({ error: 'invalid_grant' }, 401), 'auth', 'invalid_grant'],
    ['a bad request', () => json({ error: 'invalid_request' }, 400), 'permanent', 'http_400'],
    ['a server error', () => new Response('oops', { status: 502 }), 'retryable', 'http_502'],
    ['a redirect', () => new Response(null, { status: 302 }), 'permanent', 'unexpected_redirect'],
    ['a non-JSON body', () => new Response('<html>'), 'retryable', 'invalid_response'],
    ['a body without a token', () => json({ scope: 'x' }), 'retryable', 'invalid_response'],
  ])('classifies %s', async (_label, reply, kind, code) => {
    const err = await failure(connectorWith(reply).shopify.auth.refresh(ctx));
    expect(err).toMatchObject({ kind, code });
    expect(JSON.stringify(err)).not.toMatch(/refresh-1|app-secret/);
  });

  it('without a refresh token the user has to reconnect', async () => {
    const { shopify, fetch } = connectorWith(() => json(token));
    const tokens = { accessToken: 'a', scopes: [] };
    const err = await failure(shopify.auth.refresh({ ...ctx, tokens }));
    expect(err).toMatchObject({ kind: 'auth', code: 'no_refresh_token' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('revoke uninstalls the app', async () => {
    const { shopify, fetch } = connectorWith(() =>
      json({ data: { appUninstall: { userErrors: [] } } }),
    );
    await shopify.auth.revoke(ctx);
    expect(fetch.mock.calls[0]![1]!.body).toContain('appUninstall');
  });
});
