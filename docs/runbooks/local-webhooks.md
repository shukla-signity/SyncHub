# Local webhook testing with Cloudflare Tunnel

Providers (Shopify, Stripe, HubSpot) send webhooks to a public HTTPS URL. A laptop has none, so we run
`cloudflared` in Docker. It opens an outbound connection to Cloudflare, which gives us a public URL and
forwards requests to one local service. Nothing is opened on your router.

```
Provider → https://<random>.trycloudflare.com → Cloudflare → tunnel → cloudflared → TUNNEL_TARGET
```

## Start

```bash
# api must be running (profiles core + apps). TUNNEL_TARGET defaults to http://api:3000.
docker compose --env-file .env -f infra/compose/compose.base.yml -f infra/compose/compose.dev.yml \
  --profile core --profile apps --profile tunnel up -d

# Find the public URL (it changes on every start):
docker compose --env-file .env -f infra/compose/compose.base.yml -f infra/compose/compose.dev.yml \
  logs cloudflared | grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' | tail -1

# Check it:
curl -s https://<url>/healthz
```

Stop it when you are done: `docker compose ... --profile tunnel stop cloudflared`.

## Register the URL with a provider

- **Stripe:** `stripe listen --forward-to localhost:<port>/...` also works without a tunnel; or add the URL as an endpoint in the dashboard (test mode).
- **Shopify:** set the webhook address in the dev store or app config to `https://<url>/webhooks/shopify` (path is defined in M2).
- **HubSpot:** set the target URL in the developer app's webhook settings.

The random URL changes on every restart, so re-register after restarting. When that gets annoying (Shopify
app review, staging), switch to a named tunnel with a free Cloudflare account and a domain; the PLAN already
uses one in front of staging.

## Rules

1. **Expose one service only.** `TUNNEL_TARGET` must be the ingestion service (from M2), never Grafana, Prometheus or admin routes.
2. **Signature verification is mandatory.** Anyone who learns the URL can post to it. The ingestion service rejects unsigned or badly signed requests (built in M2).
3. **Treat the URL as a secret.** Do not commit it or paste it into issues; stop the tunnel when not testing.
4. **Tokens stay in `.env`** (gitignored), never in compose files.

## Limits

Quick tunnels have no uptime guarantee and are for development only. Until `apps/ingestion` exists (M2), the tunnel
can only reach the api (`/healthz`), which proves the path works.
