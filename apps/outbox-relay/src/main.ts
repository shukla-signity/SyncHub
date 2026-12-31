// Must stay the first import: it loads config and starts tracing.
import { config, stopTracing } from './instrument';

import { createDb } from '@synchub/db';
import {
  closeInOrder,
  createLogger,
  createMetrics,
  startMetricsServer,
} from '@synchub/observability';
import { createPublisher } from './publisher';
import { publishBatch, readBacklog, startRelayLoop } from './relay';

const BACKLOG_INTERVAL_MS = 15_000;

async function main(): Promise<void> {
  const logger = createLogger({
    service: config.SERVICE_NAME,
    version: config.SERVICE_VERSION,
    env: config.NODE_ENV,
    level: config.LOG_LEVEL,
  });
  const metrics = createMetrics({ service: config.SERVICE_NAME });
  const published = metrics.counter('outbox_published_total', 'Events handed to the queue');
  const failed = metrics.counter('outbox_publish_failures_total', 'Batches that failed');
  const pending = metrics.gauge('outbox_pending', 'Events waiting to be published');
  const oldestAge = metrics.gauge(
    'outbox_oldest_age_seconds',
    'Age of the oldest event waiting to be published',
  );

  const database = createDb(config.DATABASE_URL, {
    max: 2,
    onError: (err) => logger.warn({ err: err.message }, 'idle database connection lost'),
  });
  const publisher = createPublisher(config.REDIS_URL, {
    onError: (err) => logger.warn({ err: err.message }, 'redis error'),
  });
  const loop = startRelayLoop({
    publishBatch: () => publishBatch(database.db, publisher, config.OUTBOX_BATCH_SIZE),
    batchSize: config.OUTBOX_BATCH_SIZE,
    pollIntervalMs: config.OUTBOX_POLL_INTERVAL_MS,
    onPublished: (count) => {
      published.inc(count);
      logger.info({ count }, 'outbox events published');
    },
    onError: (err, failures) => {
      failed.inc();
      logger.error({ err: describe(err), failures }, 'outbox publish failed, will retry');
    },
  });

  const refreshBacklog = async () => {
    try {
      const backlog = await readBacklog(database.db);
      pending.set(backlog.pending);
      oldestAge.set(backlog.oldestAgeSeconds);
    } catch (err) {
      logger.warn({ err: describe(err) }, 'outbox backlog check failed');
    }
  };
  const poll = setInterval(() => void refreshBacklog(), BACKLOG_INTERVAL_MS);
  poll.unref();
  void refreshBacklog();

  const state = { shuttingDown: false };
  const server = await startMetricsServer(
    { host: config.METRICS_HOST, port: config.METRICS_PORT, registry: metrics.registry },
    state,
  );
  logger.info({ port: config.METRICS_PORT }, 'outbox relay started');

  const shutdown = async (signal: string) => {
    if (state.shuttingDown) return;
    state.shuttingDown = true; // healthcheck fails first
    clearInterval(poll);
    logger.info({ signal }, 'shutting down, finishing the current batch');
    const errors = await closeInOrder([
      { close: () => loop.stop() },
      publisher,
      database,
      { close: () => new Promise<void>((r) => server.close(() => r())) },
      { close: stopTracing },
    ]);
    errors.forEach((e) => logger.error({ err: e.message }, 'error during shutdown'));
    process.exit(errors.length ? 1 : 0);
  };
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));
}

/** Drizzle's own message repeats the query and its parameters; the driver's is on `cause`. */
function describe(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  return err.cause instanceof Error ? err.cause.message : err.message;
}

main().catch((err: unknown) => {
  process.stderr.write(
    `${JSON.stringify({ level: 'fatal', msg: 'startup failed', err: String(err) })}\n`,
  );
  process.exit(1);
});
