// Must stay the first import: it loads config and starts tracing.
import { config, stopTracing } from './instrument';

import { createLogger } from '@synchub/observability';
import { Queue, Worker, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import { createWorkerMetrics } from './metrics';
import { HELLO_QUEUE, processHello } from './processors/hello';
import { startMetricsServer } from './server';
import { closeInOrder } from './shutdown';

async function main(): Promise<void> {
  const logger = createLogger({
    service: config.SERVICE_NAME,
    version: config.SERVICE_VERSION,
    env: config.NODE_ENV,
    level: config.LOG_LEVEL,
  });
  const metrics = createWorkerMetrics(config.SERVICE_NAME);
  const state = { shuttingDown: false };

  // BullMQ workers need maxRetriesPerRequest: null so blocking commands wait out Redis blips.
  const connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
  connection.on('error', (err) => logger.error({ err: err.message }, 'redis error'));

  const queue = new Queue(HELLO_QUEUE, {
    connection,
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: 'exponential', delay: 1000 },
      removeOnComplete: { age: 3600, count: 1000 },
      removeOnFail: { age: 7 * 24 * 3600 },
    },
  });

  const worker = new Worker(
    HELLO_QUEUE,
    async (job: Job) => {
      const end = metrics.jobDuration.startTimer({ queue: HELLO_QUEUE });
      try {
        return await processHello(job, logger);
      } finally {
        end();
      }
    },
    { connection, concurrency: config.QUEUE_CONCURRENCY },
  );
  worker.on('completed', (job) => {
    metrics.jobsProcessed.inc({ queue: HELLO_QUEUE, status: 'completed' });
    logger.info({ job_id: job.id, queue: HELLO_QUEUE }, 'job completed');
  });
  worker.on('failed', (job, err) => {
    metrics.jobsProcessed.inc({ queue: HELLO_QUEUE, status: 'failed' });
    logger.error(
      { job_id: job?.id, queue: HELLO_QUEUE, attempt: job?.attemptsMade, err: err.message },
      'job failed',
    );
  });
  worker.on('error', (err) => logger.error({ err: err.message }, 'worker error'));

  const refreshDepth = async () => {
    try {
      const counts = await queue.getJobCounts('waiting', 'active', 'delayed', 'failed');
      for (const [s, n] of Object.entries(counts)) {
        metrics.queueDepth.set({ queue: HELLO_QUEUE, state: s }, n);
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
  logger.info({ queue: HELLO_QUEUE, port: config.METRICS_PORT }, 'worker started');

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    state.shuttingDown = true; // healthcheck fails first
    clearInterval(poll);
    logger.info({ signal }, 'shutting down, draining in-flight jobs');
    const errors = await closeInOrder([
      worker, // waits for active jobs
      queue,
      { close: () => connection.quit() },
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
