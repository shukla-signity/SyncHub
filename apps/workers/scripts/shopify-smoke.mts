// Dev check against a real store (docs/runbooks/shopify-setup.md): registers one webhook for a
// company's Shopify connection, lists the subscriptions and removes it again.
//   node --env-file=../../.env scripts/shopify-smoke.mts <tenant-id> <https-address>
import { createShopifyConnector } from '@synchub/connector-shopify';
import { createKeyring, decrypt, tokenAad } from '@synchub/crypto';
import { and, connectionCredentials, connections, createDb, eq, withTenant } from '@synchub/db';

const TOPIC = 'products/create';
const print = (line: string) => process.stdout.write(`${line}\n`);

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

const [tenantId, address] = process.argv.slice(2);
if (!tenantId || !address) throw new Error('usage: shopify-smoke.mts <tenant-id> <https-address>');

const port = process.env.PGBOUNCER_HOST_PORT ?? '6442';
const database = createDb(
  `postgres://worker_rw:${env('WORKER_DB_PASSWORD')}@localhost:${port}/${env('POSTGRES_DB')}`,
);
try {
  const [row] = await withTenant(database.db, tenantId, (tx) =>
    tx
      .select({
        id: connections.id,
        accountRef: connections.accountRef,
        token: connectionCredentials.encAccessToken,
        expiresAt: connectionCredentials.expiresAt,
      })
      .from(connections)
      .innerJoin(connectionCredentials, eq(connectionCredentials.connectionId, connections.id))
      .where(and(eq(connections.provider, 'shopify'), eq(connections.status, 'active'))),
  );
  if (!row) throw new Error('This company has no active Shopify connection');
  // Refreshing here would rotate the stored token; saving it safely arrives with the workers.
  if (row.expiresAt && row.expiresAt.getTime() <= Date.now()) {
    throw new Error('The access token has expired: connect the store again');
  }

  const keyring = createKeyring({
    ENCRYPTION_KEYS: env('ENCRYPTION_KEYS'),
    ENCRYPTION_ACTIVE_KEY_VERSION: env('ENCRYPTION_ACTIVE_KEY_VERSION'),
  });
  const shopify = createShopifyConnector({
    clientId: env('SHOPIFY_CLIENT_ID'),
    clientSecret: env('SHOPIFY_CLIENT_SECRET'),
  });
  const ctx = {
    tenantId,
    connectionId: row.id,
    accountRef: row.accountRef,
    tokens: {
      accessToken: decrypt(keyring, row.token, tokenAad(tenantId, row.id, 'access_token')),
      scopes: [],
    },
  };

  const [created] = await shopify.webhooks.register(ctx, [TOPIC], address);
  print(`registered ${TOPIC}: ${created!.externalId}`);
  for (const s of await shopify.webhooks.list(ctx)) print(`  ${s.topic} -> ${s.address}`);
  await shopify.webhooks.unregister(ctx, created!.externalId);
  print('removed it again');
} finally {
  await database.close();
}
