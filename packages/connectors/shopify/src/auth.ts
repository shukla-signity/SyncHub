import { createHmac } from 'node:crypto';
import { type ConnectorAuth, safeEqual, type TokenSet } from '@synchub/connector-sdk';
import { z } from 'zod';
import type { ShopifyClient } from './client';
import { shopifyError } from './errors';
import { assertShop, normalizeShop } from './shop';

/** Read-only for now; write-back (M5) will ask for more. */
export const SCOPES = ['read_orders', 'read_customers', 'read_products'] as const;

export interface ShopifyCredentials {
  clientId: string;
  clientSecret: string;
}

const tokenSchema = z.object({
  access_token: z.string().min(1),
  scope: z.string(),
  expires_in: z.number().positive().optional(),
  refresh_token: z.string().min(1).optional(),
});

const uninstallSchema = z.object({
  appUninstall: z.object({ userErrors: z.array(z.object({ message: z.string() })) }),
});

export function createAuth(app: ShopifyCredentials, client: ShopifyClient): ConnectorAuth {
  const appFields = { client_id: app.clientId, client_secret: app.clientSecret };
  return {
    normalizeAccountRef: normalizeShop,

    authorizeUrl({ state, redirectUri, accountRef }) {
      const url = new URL(`https://${assertShop(accountRef)}/admin/oauth/authorize`);
      url.searchParams.set('client_id', app.clientId);
      url.searchParams.set('scope', SCOPES.join(','));
      url.searchParams.set('redirect_uri', redirectUri);
      url.searchParams.set('state', state);
      return url.toString();
    },

    verifyCallback({ query, accountRef }) {
      if (!accountRef || query.shop !== accountRef) return false;
      return safeEqual(query.hmac ?? '', signCallback(query, app.clientSecret));
    },

    async exchangeCode({ code, accountRef, signal }) {
      const shop = assertShop(accountRef);
      // expiring=1: required for apps created since December 2026.
      const form = { ...appFields, code, expiring: '1' };
      return {
        tokens: toTokenSet(await client.token(shop, form, tokenSchema, signal)),
        accountRef: shop,
      };
    },

    /**
     * Shopify rotates the refresh token but keeps the old one usable until the new one is used,
     * so a lost response can be retried with the token we still hold.
     */
    async refresh({ accountRef, tokens }) {
      if (!tokens.refreshToken) {
        throw shopifyError('auth', 'no_refresh_token', 'This connection has no refresh token');
      }
      const form = {
        ...appFields,
        grant_type: 'refresh_token',
        refresh_token: tokens.refreshToken,
      };
      const next = toTokenSet(await client.token(accountRef, form, tokenSchema));
      return { ...next, refreshToken: next.refreshToken ?? tokens.refreshToken };
    },

    /** Uninstalls the app from the shop. Shopify then drops its tokens and webhooks as well. */
    async revoke(ctx) {
      const { appUninstall } = await client.graphql(
        ctx,
        'mutation { appUninstall { userErrors { message } } }',
        {},
        uninstallSchema,
      );
      const [error] = appUninstall.userErrors;
      if (error) throw shopifyError('permanent', 'uninstall_failed', error.message);
    },
  };
}

/**
 * HMAC-SHA256 (hex) over the other parameters, sorted and URL-encoded with spaces as %20. The docs
 * leave the encoding out; this matches Shopify's own @shopify/shopify-api. Unlike that library we
 * do not check `timestamp`: our state already works only once and for 10 minutes.
 */
export function signCallback(query: Readonly<Record<string, string>>, secret: string): string {
  const signed = new URLSearchParams();
  for (const key of Object.keys(query).sort()) {
    if (key !== 'hmac' && key !== 'signature') signed.append(key, query[key]!);
  }
  const message = signed.toString().replace(/\+/g, '%20');
  return createHmac('sha256', secret).update(message).digest('hex');
}

function toTokenSet(res: z.infer<typeof tokenSchema>): TokenSet {
  return {
    accessToken: res.access_token,
    refreshToken: res.refresh_token,
    expiresAt: res.expires_in ? new Date(Date.now() + res.expires_in * 1000) : undefined,
    scopes: expandScopes(res.scope),
  };
}

/** Shopify may list only write_x when read_x comes with it; our callers look for both. */
function expandScopes(scope: string): string[] {
  const granted = scope
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const implied = granted
    .filter((s) => s.startsWith('write_'))
    .map((s) => s.replace('write_', 'read_'));
  return [...new Set([...granted, ...implied])];
}
