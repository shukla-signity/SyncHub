// Must stay the first import: it loads config and starts tracing.
import { config, stopTracing } from './instrument';

import type { Connector } from '@synchub/connector-sdk';
import { createShopifyConnector } from '@synchub/connector-shopify';
import { createDb } from '@synchub/db';
import { closeInOrder, createLogger, startMetricsServer } from '@synchub/observability';
import { createIngestionMetrics } from './metrics';
import { createServer } from './server';
import { createRawStore } from './store';

const POOL_WAIT_MS = 500;

async function main(): Promise<void> {
  const logger = createLogger({
    service: config.SERVICE_NAME,
    version: config.SERVICE_VERSION,
    env: config.NODE_ENV,
    level: config.LOG_LEVEL,
  });
  const metrics = createIngestionMetrics(config.SERVICE_NAME);
  const database = createDb(config.DATABASE_URL, {
    max: config.DB_POOL_MAX,
    acquireTimeoutMs: POOL_WAIT_MS,
    onError: (err) => logger.warn({ err: err.message }, 'idle database connection lost'),
  });
  const store = createRawStore({
    endpoint: config.S3_ENDPOINT,
    region: config.S3_REGION,
    bucket: config.S3_BUCKET,
    accessKeyId: config.S3_ACCESS_KEY_ID,
    secretAccessKey: config.S3_SECRET_ACCESS_KEY,
  });
  const connectors: Connector[] = [];
  if (config.SHOPIFY_CLIENT_ID && config.SHOPIFY_CLIENT_SECRET) {
    connectors.push(
      createShopifyConnector({
        clientId: config.SHOPIFY_CLIENT_ID,
        clientSecret: config.SHOPIFY_CLIENT_SECRET,
      }),
    );
  }

  const app = createServer({
    db: database.db,
    store,
    logger,
    metrics,
    connectors: new Map(connectors.map((c) => [c.meta.provider, c])),
    maxBytes: config.WEBHOOK_MAX_BYTES,
    maxInFlight: config.WEBHOOK_MAX_IN_FLIGHT,
  });
  const state = { shuttingDown: false };
  const internal = await startMetricsServer(
    {
      host: config.METRICS_HOST,
      port: config.METRICS_PORT,
      registry: metrics.registry,
      checks: { postgres: () => database.pool.query('SELECT 1'), objectstore: store.check },
    },
    state,
  );
  await app.listen({ host: config.HOST, port: config.PORT });
  logger.info(
    {
      port: config.PORT,
      metricsPort: config.METRICS_PORT,
      providers: connectors.map((c) => c.meta.provider),
    },
    'ingestion started',
  );

  const shutdown = async (signal: string) => {
    if (state.shuttingDown) return;
    state.shuttingDown = true; // readiness fails first
    logger.info({ signal }, 'shutting down, finishing requests in progress');
    const errors = await closeInOrder([
      app, // waits for requests in progress
      database,
      store,
      { close: () => new Promise<void>((r) => internal.close(() => r())) },
      { close: stopTracing },
    ]);
    errors.forEach((e) => logger.error({ err: e.message }, 'error during shutdown'));
    process.exit(errors.length ? 1 : 0);
  };
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err: unknown) => {
  process.stderr.write(
    `${JSON.stringify({ level: 'fatal', msg: 'startup failed', err: String(err) })}\n`,
  );
  process.exit(1);
});
