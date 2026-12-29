import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { WEBHOOK_TOPICS } from './webhooks';
import { connectorWith, ctx, failure, json, SECRET, SHOP } from './testing';

const URI = 'https://hooks.example/webhooks/shopify';

/** A tiny shop that keeps subscriptions, two per page so paging is exercised. */
function fakeShop(initial: { topic: string; uri: string }[] = []) {
  let next = 1;
  const subs = initial.map((s) => ({ id: `gid://${next++}`, ...s }));
  const state = { failCreateOf: '', deleted: [] as string[] };
  const { shopify } = connectorWith((_url, init) => {
    const { query, variables } = JSON.parse(init.body as string);
    if (query.includes('webhookSubscriptionCreate')) {
      if (variables.topic === state.failCreateOf) return json({}, 503);
      const sub = { id: `gid://${next++}`, topic: variables.topic, uri: variables.input.uri };
      subs.push(sub);
      const result = { webhookSubscription: { id: sub.id }, userErrors: [] };
      return json({ data: { webhookSubscriptionCreate: result } });
    }
    if (query.includes('webhookSubscriptionDelete')) {
      const i = subs.findIndex((s) => s.id === variables.id);
      if (i >= 0) state.deleted.push(subs.splice(i, 1)[0]!.id);
      const userErrors = i >= 0 ? [] : [{ message: 'Webhook subscription does not exist' }];
      return json({ data: { webhookSubscriptionDelete: { userErrors } } });
    }
    const from = Number(variables.after ?? 0);
    const pageInfo = { hasNextPage: from + 2 < subs.length, endCursor: String(from + 2) };
    return json({
      data: { webhookSubscriptions: { nodes: subs.slice(from, from + 2), pageInfo } },
    });
  });
  return { shopify, subs, state };
}

const topics = ['orders/create', 'customers/update', 'app/uninstalled'];

describe('register', () => {
  it('creates everything on an empty shop, and nothing the second time', async () => {
    const { shopify, subs } = fakeShop();
    await shopify.webhooks.register(ctx, topics, URI);
    const again = await shopify.webhooks.register(ctx, topics, URI);
    expect(subs.map((s) => s.topic)).toEqual([
      'ORDERS_CREATE',
      'CUSTOMERS_UPDATE',
      'APP_UNINSTALLED',
    ]);
    expect(again.map((s) => s.topic)).toEqual(topics);
    expect(await shopify.webhooks.list(ctx)).toEqual(again);
  });

  it('finishes a run that stopped halfway', async () => {
    const { shopify, subs, state } = fakeShop();
    state.failCreateOf = 'CUSTOMERS_UPDATE';
    await failure(shopify.webhooks.register(ctx, topics, URI));
    expect(subs).toHaveLength(1);
    state.failCreateOf = '';
    await shopify.webhooks.register(ctx, topics, URI);
    expect(subs).toHaveLength(3);
  });

  it('moves to a new address and leaves other topics alone', async () => {
    const { shopify, subs, state } = fakeShop([
      { topic: 'ORDERS_CREATE', uri: 'https://old.example' },
      { topic: 'CARTS_CREATE', uri: 'https://old.example' },
    ]);
    await shopify.webhooks.register(ctx, ['orders/create'], URI);
    expect(state.deleted).toEqual(['gid://1']);
    expect(subs.map((s) => [s.topic, s.uri])).toEqual([
      ['CARTS_CREATE', 'https://old.example'],
      ['ORDERS_CREATE', URI],
    ]);
  });

  it('refuses unknown topics before calling Shopify', async () => {
    const { shopify, fetch } = connectorWith(() => json({}));
    const err = await failure(shopify.webhooks.register(ctx, ['shop/redact'], URI));
    expect(err.code).toBe('unsupported_topic');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ['Address for this topic has already been taken', 'retryable'],
    ['Address is not allowed', 'permanent'],
  ])('a userError "%s" is %s', async (message, kind) => {
    const { shopify } = connectorWith((_url, init) =>
      String(init.body).includes('webhookSubscriptionCreate')
        ? json({
            data: {
              webhookSubscriptionCreate: { webhookSubscription: null, userErrors: [{ message }] },
            },
          })
        : json({
            data: {
              webhookSubscriptions: {
                nodes: [],
                pageInfo: { hasNextPage: false, endCursor: null },
              },
            },
          }),
    );
    const err = await failure(shopify.webhooks.register(ctx, ['orders/create'], URI));
    expect(err.kind).toBe(kind);
  });

  it('unregistering something already gone succeeds', async () => {
    await fakeShop().shopify.webhooks.unregister(ctx, 'gid://99');
  });

  it('covers orders, customers, products and uninstall', () => {
    expect(WEBHOOK_TOPICS).toHaveLength(9);
  });
});

describe('inbound webhooks', () => {
  const { shopify } = connectorWith(() => json({}));
  const rawBody = Buffer.from('{"id":1}');
  const sign = (body: Buffer, secret = SECRET) =>
    createHmac('sha256', secret).update(body).digest('base64');
  const headers = {
    'x-shopify-hmac-sha256': sign(rawBody),
    'x-shopify-webhook-id': 'wh-1',
    'x-shopify-event-id': 'ev-1',
    'x-shopify-topic': 'orders/create',
    'x-shopify-shop-domain': SHOP,
    'x-shopify-triggered-at': '2026-12-29T10:00:00.123456789Z',
  };

  it('accepts a genuine delivery and parses it', () => {
    expect(shopify.webhooks.verify({ headers, rawBody })).toBe(true);
    expect(shopify.webhooks.parse({ headers, rawBody })).toEqual([
      {
        providerEventId: 'wh-1',
        topic: 'orders/create',
        accountRef: SHOP,
        occurredAt: new Date('2026-12-29T10:00:00.123Z'),
        payload: { id: 1 },
      },
    ]);
  });

  it('refuses a changed body, a wrong secret, no signature and a non-object', () => {
    const check = (h: Record<string, string | undefined>, body = rawBody) =>
      shopify.webhooks.verify({ headers: h, rawBody: body });
    expect(check(headers, Buffer.from('{"id":2}'))).toBe(false);
    expect(check({ 'x-shopify-hmac-sha256': sign(rawBody, 'other') })).toBe(false);
    expect(check({})).toBe(false);
    const list = Buffer.from('[1]');
    expect(check({ 'x-shopify-hmac-sha256': sign(list) }, list)).toBe(false);
  });

  it.each(['x-shopify-webhook-id', 'x-shopify-topic', 'x-shopify-shop-domain'])(
    'refuses a delivery without %s',
    (name) => {
      expect(() =>
        shopify.webhooks.parse({ headers: { ...headers, [name]: undefined }, rawBody }),
      ).toThrow(/headers/);
    },
  );
});
