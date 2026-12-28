import { createHmac, timingSafeEqual } from 'node:crypto';
import { classifyUnknown } from '../classify';
import { rawEventSchema, type Connector, type RawEvent, type WebhookSubscription } from '../types';

export const FAKE_PROVIDER = 'fake';

export interface FakeConnectorOptions {
  /** HMAC-SHA256 secret for webhook signatures. */
  webhookSecret?: string;
  /**
   * Makes every network-ish call throw this value. Use it to drive retry/DLQ paths in tests:
   * pass a ConnectorError, an object like { status: 429, headers }, or any Error.
   */
  failWith?: unknown;
}

/**
 * An in-memory provider for tests of the OAuth flow, ingestion and workers.
 * Webhook format: header `x-fake-event-id`, `x-fake-topic`, `x-fake-account`,
 * `x-fake-hmac` = base64(HMAC-SHA256(secret, rawBody)); body is JSON.
 * OAuth callback: `code`, `state`, `account` and `hmac` (see signFakeCallback).
 */
export function createFakeConnector(opts: FakeConnectorOptions = {}): Connector & {
  subscriptions: WebhookSubscription[];
} {
  const secret = opts.webhookSecret ?? 'fake-webhook-secret';
  const subscriptions: WebhookSubscription[] = [];
  let nextId = 1;

  const maybeFail = () => {
    if (opts.failWith !== undefined) throw opts.failWith;
  };

  return {
    subscriptions,
    meta: {
      provider: FAKE_PROVIDER,
      displayName: 'Fake',
      apiVersion: '2026-01',
      authType: 'oauth2_pkce',
      scopes: ['read_things'],
      entities: ['things'],
      rateLimit: { strategy: 'fixed_window', capacity: 100, rate: 10 },
    },
    auth: {
      normalizeAccountRef(input) {
        const ref = input.trim().toLowerCase();
        return /^[a-z0-9-]{1,60}\.fake\.example$/.test(ref) ? ref : null;
      },
      authorizeUrl({ state, redirectUri, pkceChallenge }) {
        const url = new URL('https://fake.example/oauth/authorize');
        url.searchParams.set('state', state);
        url.searchParams.set('redirect_uri', redirectUri);
        if (pkceChallenge) {
          url.searchParams.set('code_challenge', pkceChallenge);
          url.searchParams.set('code_challenge_method', 'S256');
        }
        return url.toString();
      },
      verifyCallback({ query, accountRef }) {
        if (query.account !== accountRef) return false;
        return safeEqual(query.hmac ?? '', signFakeCallback(query, secret));
      },
      async exchangeCode({ code, accountRef }) {
        maybeFail();
        return {
          tokens: { accessToken: `fake-token-for-${code}`, scopes: ['read_things'] },
          accountRef: accountRef ?? 'acct-1',
        };
      },
      async refresh(ctx) {
        maybeFail();
        return ctx.tokens;
      },
      async revoke() {
        maybeFail();
      },
    },
    webhooks: {
      async register(_ctx, topics, address) {
        maybeFail();
        const created = topics.map((topic) => ({ externalId: String(nextId++), topic, address }));
        subscriptions.push(...created);
        return created;
      },
      async unregister(_ctx, externalId) {
        maybeFail();
        const i = subscriptions.findIndex((s) => s.externalId === externalId);
        if (i >= 0) subscriptions.splice(i, 1);
      },
      async list() {
        maybeFail();
        return [...subscriptions];
      },
      verify({ headers, rawBody }) {
        return safeEqual(headers['x-fake-hmac'] ?? '', signFakeWebhook(rawBody, secret));
      },
      parse({ headers, rawBody }): RawEvent[] {
        return [
          rawEventSchema.parse({
            providerEventId: headers['x-fake-event-id'],
            topic: headers['x-fake-topic'],
            accountRef: headers['x-fake-account'],
            payload: JSON.parse(rawBody.toString('utf8')) as unknown,
          }),
        ];
      },
    },
    classifyError: (err) => classifyUnknown(err, FAKE_PROVIDER),
  };
}

export function signFakeWebhook(rawBody: Buffer | string, secret = 'fake-webhook-secret'): string {
  return createHmac('sha256', secret).update(rawBody).digest('base64');
}

/** Signs the other callback parameters, sorted by name, the way Shopify does. */
export function signFakeCallback(
  query: Readonly<Record<string, string>>,
  secret = 'fake-webhook-secret',
): string {
  const message = Object.keys(query)
    .filter((k) => k !== 'hmac')
    .sort()
    .map((k) => `${k}=${query[k]}`)
    .join('&');
  return createHmac('sha256', secret).update(message).digest('hex');
}

function safeEqual(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  // Length check first: timingSafeEqual throws on unequal lengths.
  return a.length === b.length && timingSafeEqual(a, b);
}
