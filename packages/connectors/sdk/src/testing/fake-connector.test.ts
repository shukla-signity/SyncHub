import { describe, expect, it } from 'vitest';
import { decideRetry } from '../backoff';
import { ConnectorError, isConnectorError } from '../errors';
import type { ConnectionContext, Connector, InboundWebhook } from '../types';
import { createFakeConnector, signFakeCallback, signFakeWebhook } from './fake-connector';

const ctx: ConnectionContext = {
  tenantId: 't1',
  connectionId: 'c1',
  accountRef: 'acct-1',
  tokens: { accessToken: 'a', scopes: [] },
};

function webhook(body: string, hmac = signFakeWebhook(body)): InboundWebhook {
  return {
    rawBody: Buffer.from(body),
    headers: {
      'x-fake-hmac': hmac,
      'x-fake-event-id': 'evt_1',
      'x-fake-topic': 'things/create',
      'x-fake-account': 'acct-1',
    },
  };
}

describe('fake connector', () => {
  it('satisfies the Connector contract', () => {
    const c: Connector = createFakeConnector();
    expect(c.meta.provider).toBe('fake');
  });

  it('builds an authorize URL with state and PKCE', () => {
    const url = new URL(
      createFakeConnector().auth.authorizeUrl({
        state: 's1',
        redirectUri: 'http://localhost/cb',
        pkceChallenge: 'chal',
      }),
    );
    expect(url.searchParams.get('state')).toBe('s1');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
  });

  it.each([
    [' Shop-1.FAKE.example ', 'shop-1.fake.example'],
    ['shop.fake.example.evil.com', null],
    ['https://shop.fake.example', null],
    ['', null],
  ])('normalises the account %j to %j', (input, expected) => {
    expect(createFakeConnector().auth.normalizeAccountRef!(input)).toBe(expected);
  });

  describe('callback verification', () => {
    const { auth } = createFakeConnector();
    const accountRef = 'shop.fake.example';
    const query = { code: 'c1', state: 's1', account: accountRef };
    const hmac = signFakeCallback(query);

    it('accepts a signed callback for the requested account', () => {
      expect(auth.verifyCallback!({ query: { ...query, hmac }, accountRef })).toBe(true);
    });
    it('rejects a missing signature, a changed code and another account', () => {
      expect(auth.verifyCallback!({ query, accountRef })).toBe(false);
      expect(auth.verifyCallback!({ query: { ...query, code: 'c2', hmac }, accountRef })).toBe(
        false,
      );
      expect(
        auth.verifyCallback!({ query: { ...query, hmac }, accountRef: 'other.fake.example' }),
      ).toBe(false);
    });
  });

  it('registers, lists and unregisters subscriptions', async () => {
    const c = createFakeConnector();
    const [sub] = await c.webhooks.register(ctx, ['things/create'], 'https://in.example');
    expect(await c.webhooks.list(ctx)).toHaveLength(1);
    await c.webhooks.unregister(ctx, sub!.externalId);
    expect(await c.webhooks.list(ctx)).toHaveLength(0);
  });

  describe('webhook verification', () => {
    const c = createFakeConnector();
    const body = '{"id":1}';

    it('accepts a correct signature and parses one event', () => {
      const req = webhook(body);
      expect(c.webhooks.verify(req)).toBe(true);
      expect(c.webhooks.parse(req)).toEqual([
        expect.objectContaining({ providerEventId: 'evt_1', payload: { id: 1 } }),
      ]);
    });

    it('rejects a tampered body', () => {
      expect(c.webhooks.verify({ ...webhook(body), rawBody: Buffer.from('{"id":2}') })).toBe(false);
    });

    it('rejects a missing or wrong-length signature without throwing', () => {
      expect(c.webhooks.verify(webhook(body, ''))).toBe(false);
      expect(c.webhooks.verify(webhook(body, 'short'))).toBe(false);
    });

    it('rejects a signature made with another secret', () => {
      expect(c.webhooks.verify(webhook(body, signFakeWebhook(body, 'other')))).toBe(false);
    });

    it('parse fails loudly when the event id header is missing', () => {
      const req = webhook(body);
      delete req.headers['x-fake-event-id'];
      expect(() => c.webhooks.parse(req)).toThrow();
    });
  });

  describe('scripted failures drive the retry decision', () => {
    it('a 429 with Retry-After becomes a timed retry', async () => {
      const c = createFakeConnector({ failWith: { status: 429, headers: { 'retry-after': '3' } } });
      const e = await c.auth.exchangeCode({ code: 'x', redirectUri: 'r' }).catch(c.classifyError);
      expect(isConnectorError(e)).toBe(true);
      expect(decideRetry(e as ConnectorError, 1)).toEqual({ retry: true, delayMs: 3000 });
    });

    it('a 401 stops immediately with reason auth', async () => {
      const c = createFakeConnector({ failWith: { status: 401 } });
      const e = await c.webhooks.list(ctx).catch(c.classifyError);
      expect(decideRetry(e as ConnectorError, 1)).toEqual({ retry: false, reason: 'auth' });
    });
  });
});
