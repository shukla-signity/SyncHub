import type { ConnectionContext, ConnectorError } from '@synchub/connector-sdk';
import { vi } from 'vitest';
import type { Fetch } from './client';
import { createShopifyConnector } from './index';

export const SECRET = 'app-secret';
export const SHOP = 'my-shop.myshopify.com';

export const ctx: ConnectionContext = {
  tenantId: 't1',
  connectionId: 'c1',
  accountRef: SHOP,
  tokens: { accessToken: 'access-1', refreshToken: 'refresh-1', scopes: [] },
};

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers });

/** A connector whose HTTP calls are answered by `reply`. */
export function connectorWith(reply: (url: string, init: RequestInit) => Response) {
  const fetch = vi.fn(async (url: unknown, init?: RequestInit) => reply(String(url), init!));
  const shopify = createShopifyConnector({
    clientId: 'app-id',
    clientSecret: SECRET,
    fetch: fetch as unknown as Fetch,
  });
  return { shopify, fetch };
}

export const failure = (promise: Promise<unknown>): Promise<ConnectorError> =>
  promise.then(
    () => {
      throw new Error('expected a failure');
    },
    (e: ConnectorError) => e,
  );
