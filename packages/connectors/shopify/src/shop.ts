import { ConnectorError } from '@synchub/connector-sdk';

const HANDLE = '[a-z0-9][a-z0-9-]{0,62}';
const SHOP_INPUT = new RegExp(`^(?:https://)?(${HANDLE})\\.myshopify\\.com/?$`, 'i');
const BARE_HANDLE = new RegExp(`^${HANDLE}$`, 'i');
const SHOP_DOMAIN = new RegExp(`^${HANDLE}\\.myshopify\\.com$`);

/** Accepts `my-shop`, `my-shop.myshopify.com` or its https URL. Null when it is none of them. */
export function normalizeShop(input: string): string | null {
  const text = input.trim();
  const handle = SHOP_INPUT.exec(text)?.[1] ?? (BARE_HANDLE.test(text) ? text : undefined);
  return handle ? `${handle.toLowerCase()}.myshopify.com` : null;
}

/**
 * Called right before a shop name becomes a request host. The secret and tokens go to that host,
 * so a bad value from any source must stop here.
 */
export function assertShop(shop: string | undefined): string {
  if (shop === undefined || !SHOP_DOMAIN.test(shop)) {
    throw new ConnectorError({
      kind: 'permanent',
      provider: 'shopify',
      code: 'invalid_shop',
      message: 'Not a valid myshopify.com domain',
    });
  }
  return shop;
}
