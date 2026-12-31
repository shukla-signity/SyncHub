# One provider app, many companies

SyncHub registers **one app per provider** and uses it for every company. The client ID and secret in `.env` identify SyncHub, not a company. What differs per company is the token the provider issues when an account is approved. Decision: [ADR-030](DECISIONS.md).

|                | Client ID + secret    | Access + refresh token                        |
| -------------- | --------------------- | --------------------------------------------- |
| **Identifies** | SyncHub, the app      | One store's permission                        |
| **How many**   | One pair per provider | One set per connected store                   |
| **Stored in**  | `.env` or a secret    | `connection_credentials`, envelope-encrypted  |
| **Comes from** | Us, once              | The provider, when an owner or admin approves |

```
              SyncHub's Shopify app (one client ID + secret)
                   |                              |
Company A approves its store          Company B approves its store
                   |                              |
      token A, tenant_id = A          token B, tenant_id = B
```

## The connect flow

1. An owner or admin enters a shop address on the Integrations page.
2. The api saves a one-time state with the company, user and shop, then sends the browser to Shopify.
3. The person approves, and Shopify sends the browser back with a code.
4. The api uses up the state, swaps the code for tokens and saves them encrypted under that company.

## How companies stay separate

- **The company comes from the session**, never from the request, and must match the saved state ([oauth.service.ts](../apps/api/src/connections/oauth.service.ts)).
- **Row-level security** hides other companies' rows ([0005 migration](../packages/db/migrations/0005_connectors_rls_grants.sql)).
- **Encryption is bound to the row**: a token copied to another company's row does not decrypt ([token-aad.ts](../packages/crypto/src/token-aad.ts)).
- **One live owner per store**: the unique index `connections_live_account_uq` stops two companies from holding the same store ([schema.ts](../packages/db/src/schema.ts)).

## If the app secret leaks

It affects every company, because Shopify signs callbacks and webhooks with it. Someone who has it could forge those signatures. It does not contain any store's token. Keep it on the server only, and rotate it at once if it is exposed.

## Before real customers connect

Checked on [shopify.dev](https://shopify.dev/docs/apps/launch/distribution) on 2026-12-30:

- SyncHub needs **public distribution**, which requires Shopify's approval and a one-time App Store registration fee.
- A custom-distribution app only works on a single store, stores in one Plus organization, or development stores.
- **The method cannot be changed after it is selected**, so do not pick custom distribution for the production app.

## Companies bringing their own app

Not supported. It would need:

- encrypted storage for each company's client ID and secret, and a settings page for them;
- connect and token refresh to use that company's credentials;
- webhook ingestion to choose the right secret **before** it can check a signature, for example with a separate webhook address per connection.
