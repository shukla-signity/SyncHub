# Connect a Shopify dev store (local)

All free. Shopify changes its dashboard often; the steps below were checked against shopify.dev on 2026-12-28.

One app serves every company; see [oauth-multi-tenancy](../oauth-multi-tenancy.md) for why.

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
   address. A dev store needs no review. Without this the store still connects, but registering webhooks
   fails with "not approved to subscribe to webhook topics containing protected customer data" and the
   connection shows an error. Fix the access, then connect the store again.

## 2. Configure SyncHub

Copy the client ID and secret from the app's **Settings** page into `.env` (never into chat or git):

```
SHOPIFY_CLIENT_ID=...
SHOPIFY_CLIENT_SECRET=...
```

`.env` also needs `ENCRYPTION_KEYS`, `ENCRYPTION_ACTIVE_KEY_VERSION`, `INGESTION_DB_PASSWORD`,
`RELAY_DB_PASSWORD`, `INGESTION_S3_ACCESS_KEY` and `INGESTION_S3_SECRET_KEY` (dev values are in
`.env.example`). Then run the migrations and rebuild:

```bash
set -a; . ./.env; set +a
pnpm db:migrate
docker compose --env-file .env -f infra/compose/compose.base.yml -f infra/compose/compose.dev.yml \
  --profile core --profile apps up -d --build
```

## 3. Connect

1. On `http://localhost:3002`, sign in as an owner or admin with 2FA on.
2. Open **Integrations** and choose **Connect Shopify store**.
3. Enter the shop address and choose **Continue to Shopify**, then approve.

You return to Integrations with "Shopify is connected" and the store listed. A red message says what went
wrong (the codes are in `apps/api/src/connections/oauth-error.ts`).

## 4. Check the webhook calls

> **Do not run this against a connected store that receives webhooks.** Registering replaces
> `products/create` subscriptions at other addresses, and the script then removes its own, so the store is
> left with none. Use it only before webhooks are turned on. To restore them, connect the store again.

Registers one `products/create` webhook, lists the subscriptions and removes it. It needs the company's id
(`tenants.id`) and any public https address; nothing is delivered to it.

```bash
pnpm build
cd apps/workers
node --env-file=../../.env scripts/shopify-smoke.mts <tenant-id> https://example.com/webhooks/shopify
```

The access token lasts one hour. Workers refresh it when a job needs it, but the smoke script does not. If it has expired, connect again or turn webhooks on first.

## 5. Receive real webhooks

1. Start the tunnel and set `INGESTION_PUBLIC_URL` (see [local-webhooks](local-webhooks.md)).
2. `docker logs synchub-workers-1` shows "webhooks registered" shortly after the restart.
3. Change a product in the dev store. `docker logs synchub-ingestion-1` shows "webhook stored", and:

```bash
docker exec synchub-postgres-1 sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
  -c "SELECT topic, status, received_at FROM raw_events ORDER BY received_at DESC LIMIT 5"'
```

The status stays `received` until the normalize worker exists (M3).
