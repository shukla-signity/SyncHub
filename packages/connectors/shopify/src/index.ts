import type { Connector } from '@synchub/connector-sdk';
import { createAuth, SCOPES, type ShopifyCredentials } from './auth';
import { API_VERSION, type Fetch, ShopifyClient } from './client';
import { classifyShopifyError, PROVIDER } from './errors';
import { createWebhooks } from './webhooks';

export { signCallback } from './auth';
export { WEBHOOK_TOPICS } from './webhooks';

export interface ShopifyConnectorOptions extends ShopifyCredentials {
  /** Replaced in tests. */
  fetch?: Fetch;
}

export function createShopifyConnector(opts: ShopifyConnectorOptions): Connector {
  // An empty secret would make every signature forgeable.
  if (!opts.clientId || !opts.clientSecret) {
    throw new Error('Shopify connector needs a client id and secret');
  }
  const client = new ShopifyClient(opts.fetch ?? globalThis.fetch);
  return {
    meta: {
      provider: PROVIDER,
      displayName: 'Shopify',
      apiVersion: API_VERSION,
      authType: 'shopify_oauth',
      scopes: SCOPES,
      entities: ['orders', 'customers', 'products'],
      // The Standard plan, the lowest one. Larger plans allow more.
      rateLimit: { strategy: 'points', capacity: 2000, rate: 100 },
    },
    auth: createAuth(opts, client),
    webhooks: createWebhooks(opts.clientSecret, client),
    classifyError: classifyShopifyError,
  };
}
