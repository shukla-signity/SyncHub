// Must stay the first import: it loads config and starts tracing.
import { config, stopTracing } from './instrument';

import type { Connector } from '@synchub/connector-sdk';
import { createShopifyConnector } from '@synchub/connector-shopify';
import { createKeyring } from '@synchub/crypto';
import { createDb } from '@synchub/db';
import { closeInOrder, createLogger, startMetricsServer } from '@synchub/observability';
import { DOMAIN_EVENTS_QUEUE, MAINTENANCE_QUEUE } from '@synchub/queue';
import { type Job, Queue, Worker, type WorkerOptions } from 'bullmq';
import { Redis } from 'ioredis';
import type { WorkerDeps } from './deps';
import { createWorkerMetrics } from './metrics';
import { processEvent, retryDelay } from './process-event';
import { SWEEP_INTERVAL_MS, SWEEP_JOB, sweepMissingWebhooks } from './sweep';

async function main(): Promise<void> {
  const logger = createLogger({
    service: config.SERVICE_NAME,
    version: config.SERVICE_VERSION,
    env: config.NODE_ENV,
    level: config.LOG_LEVEL,
  });
  const metrics = createWorkerMetrics(config.SERVICE_NAME);
  const state = { shuttingDown: false };

  const database = createDb(config.DATABASE_URL, {
    // Every job may hold one connection while it waits for a token lock.
    max: config.QUEUE_CONCURRENCY + 2,
    onError: (err) => logger.warn({ err: err.message }, 'idle database connection lost'),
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
  const deps: WorkerDeps = {
    db: database.db,
    keyring: createKeyring({
      ENCRYPTION_KEYS: config.ENCRYPTION_KEYS,
      ENCRYPTION_ACTIVE_KEY_VERSION: String(config.ENCRYPTION_ACTIVE_KEY_VERSION),
    }),
    connectors: new Map(connectors.map((c) => [c.meta.provider, c])),
    ingestionUrl: config.INGESTION_PUBLIC_URL,
    logger,
  };

  // BullMQ workers need maxRetriesPerRequest: null so blocking commands wait out Redis blips.
  const connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
  connection.on('error', (err) => logger.error({ err: err.message }, 'redis error'));
  const events = new Queue(DOMAIN_EVENTS_QUEUE, { connection });
  const maintenance = new Queue(MAINTENANCE_QUEUE, { connection });
  const queues = [events, maintenance];
  for (const q of queues) q.on('error', (err) => logger.error({ err: err.message }, 'queue error'));

  const startWorker = (
    name: string,
    process: (job: Job) => Promise<unknown>,
    opts: Omit<WorkerOptions, 'connection'>,
  ) => {
    const worker = new Worker(
      name,
      async (job: Job) => {
        const end = metrics.jobDuration.startTimer({ queue: name });
        try {
          return await process(job);
        } finally {
          end();
        }
      },
      { connection, ...opts },
    );
    worker.on('completed', (job) => {
      metrics.jobsProcessed.inc({ queue: name, status: 'completed' });
      logger.info({ job_id: job.id, queue: name }, 'job completed');
    });
    worker.on('failed', (job, err) => {
      metrics.jobsProcessed.inc({ queue: name, status: 'failed' });
      logger.error(
        { job_id: job?.id, queue: name, attempt: job?.attemptsMade, err: err.message },
        'job failed',
      );
    });
    worker.on('error', (err) => logger.error({ err: err.message }, 'worker error'));
    return worker;
  };

  const workers = [
    startWorker(DOMAIN_EVENTS_QUEUE, (job) => processEvent(deps, job), {
      concurrency: config.QUEUE_CONCURRENCY,
      settings: { backoffStrategy: retryDelay },
    }),
    startWorker(MAINTENANCE_QUEUE, () => sweepMissingWebhooks(deps, events), { concurrency: 1 }),
  ];

  // One schedule in Redis however many workers run. Not awaited: Redis may still be starting.
  const schedule = config.INGESTION_PUBLIC_URL
    ? maintenance.upsertJobScheduler(
        SWEEP_JOB,
        { every: SWEEP_INTERVAL_MS },
        { name: SWEEP_JOB, opts: { removeOnComplete: 10, removeOnFail: 100 } },
      )
    : maintenance.removeJobScheduler(SWEEP_JOB);
  schedule.catch((err: unknown) => logger.error({ err: String(err) }, 'scheduling failed'));

  const refreshDepth = async () => {
    try {
      for (const queue of queues) {
        const counts = await queue.getJobCounts('waiting', 'active', 'delayed', 'failed');
        for (const [s, n] of Object.entries(counts)) {
          metrics.queueDepth.set({ queue: queue.name, state: s }, n);
        }
      }
    } catch (err) {
      logger.warn({ err: String(err) }, 'queue depth poll failed');
    }
  };
  const poll = setInterval(() => void refreshDepth(), config.QUEUE_POLL_INTERVAL_MS);
  poll.unref();
  void refreshDepth();

  const server = await startMetricsServer(
    { host: config.METRICS_HOST, port: config.METRICS_PORT, registry: metrics.registry },
    state,
  );
  logger.info(
    {
      queues: queues.map((q) => q.name),
      providers: [...deps.connectors.keys()],
      webhooks: config.INGESTION_PUBLIC_URL ? 'on' : 'off',
      port: config.METRICS_PORT,
    },
    'worker started',
  );

  const shutdown = async (signal: string) => {
    if (state.shuttingDown) return;
    state.shuttingDown = true; // healthcheck fails first
    clearInterval(poll);
    logger.info({ signal }, 'shutting down, draining in-flight jobs');
    const errors = await closeInOrder([
      ...workers, // wait for active jobs
      ...queues,
      { close: () => connection.quit() },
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

main().catch((err: unknown) => {
  process.stderr.write(
    `${JSON.stringify({ level: 'fatal', msg: 'startup failed', err: String(err) })}\n`,
  );
  process.exit(1);
});
