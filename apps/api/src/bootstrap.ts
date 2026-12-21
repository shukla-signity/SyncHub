import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { randomUUID } from 'node:crypto';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { createLogger } from '@synchub/observability';
import { Logger as PinoNestLogger } from 'nestjs-pino';
import type { DestinationStream } from 'pino';
import { AppModule } from './app.module';
import type { ApiConfig } from './config';
import { buildApiMetrics } from './metrics/metrics';

/** Builds the app without listening, so tests and main share one code path. */
export async function createApp(
  config: ApiConfig,
  logDestination?: DestinationStream,
): Promise<NestFastifyApplication> {
  const logger = createLogger(
    {
      service: config.SERVICE_NAME,
      version: config.SERVICE_VERSION,
      env: config.NODE_ENV,
      level: config.LOG_LEVEL,
    },
    logDestination,
  );
  const metrics = buildApiMetrics(config.SERVICE_NAME);

  const adapter = new FastifyAdapter({
    bodyLimit: 1_048_576,
    trustProxy: true,
    // Propagate the caller's request id (bounded length) or generate a UUID.
    requestIdHeader: 'x-request-id',
    genReqId: () => randomUUID(),
  });
  adapter.getInstance().addHook('onRequest', async (req) => {
    if (req.id.length > 128) req.id = randomUUID();
  });
  // Record request duration with the route template (not the raw URL) to keep cardinality bounded.
  adapter.getInstance().addHook('onResponse', async (req, reply) => {
    metrics.httpDuration.observe(
      {
        method: req.method,
        route: req.routeOptions.url ?? 'unmatched',
        status_code: String(reply.statusCode),
      },
      reply.elapsedTime / 1000,
    );
  });

  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.register({ config, logger, metrics }),
    adapter,
    { bufferLogs: true },
  );
  app.useLogger(app.get(PinoNestLogger));
  return app;
}
