# Connect a Shopify dev store (local)

All free. Shopify changes its dashboard often; the steps below were checked against shopify.dev on 2026-12-28.

## 1. Account, store and app

1. Create a Shopify Partner account and open the [Dev Dashboard](https://dev.shopify.com/dashboard/).
2. **Stores → Create store**, type **Dev**. Note its `<name>.myshopify.com` address.
3. **Apps → Create app → Start from Dev Dashboard**.
4. In the app's version, set and then **Release**:
   - Scopes: `read_orders,read_customers,read_products`
   - Webhooks API version: `2026-10`
   - Redirect URL: `http://localhost:3002/v1/connections/shopify/callback`
     If a localhost URL is refused, run a tunnel to the web app, use its URL here and set `WEB_ORIGIN` and
     `BETTER_AUTH_URL` to match (see [local-webhooks](local-webhooks.md)).
5. **Settings → Access requests**: ask for customer and order data, including name, email, phone and
   address. A dev store needs no review.

## 2. Configure SyncHub

Copy the client ID and secret from the app's **Settings** page into `.env` (never into chat or git):

```
SHOPIFY_CLIENT_ID=...
SHOPIFY_CLIENT_SECRET=...
```

`.env` also needs `ENCRYPTION_KEYS`, `ENCRYPTION_ACTIVE_KEY_VERSION`, `INGESTION_DB_PASSWORD` and
`RELAY_DB_PASSWORD` (dev values are in `.env.example`). Then run the migrations and rebuild:

```bash
set -a; . ./.env; set +a
pnpm db:migrate
docker compose --env-file .env -f infra/compose/compose.base.yml -f infra/compose/compose.dev.yml \
  --profile core --profile apps up -d --build
```

## 3. Connect

The Integrations page comes in slice 8, so start the connect from the browser console on
`http://localhost:3002`, signed in as an owner with 2FA on:

```js
const res = await fetch('/v1/connections/shopify/start', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ accountRef: '<name>.myshopify.com' }),
});
location.href = (await res.json()).url;
```

Approve in Shopify. You should land on `/integrations?connected=shopify` (a 404 page until slice 8). An
`?error=<code>` in the address says what went wrong (codes: `apps/api/src/connections/oauth-error.ts`).

## 4. Check the webhook calls

Registers one `products/create` webhook, lists the subscriptions and removes it. It needs the company's id
(`tenants.id`) and any public https address; nothing is delivered to it.

```bash
pnpm build
cd apps/workers
node --env-file=../../.env scripts/shopify-smoke.mts <tenant-id> https://example.com/webhooks/shopify
```

The access token lasts one hour and nothing refreshes it yet (slice 7), so connect again if it has expired.
