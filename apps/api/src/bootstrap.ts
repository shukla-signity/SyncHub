import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { randomUUID } from 'node:crypto';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { createDb } from '@synchub/db';
import { createLogger } from '@synchub/observability';
import { Logger as PinoNestLogger } from 'nestjs-pino';
import type { DestinationStream } from 'pino';
import { AppModule } from './app.module';
import type { ApiConfig } from './config';
import { createAuth } from './identity/auth';
import { mountAuthRoutes } from './identity/fastify-auth-route';
import { createSmtpMailer, type Mailer } from './identity/mailer';
import { buildApiMetrics } from './metrics/metrics';

/** Builds the app without listening, so tests and main share one code path. */
export async function createApp(
  config: ApiConfig,
  logDestination?: DestinationStream,
  overrides: { mailer?: Mailer } = {},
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
  // The pool connects lazily, so building the app does not need a reachable database.
  const db = createDb(config.DATABASE_URL);
  const mailer = overrides.mailer ?? createSmtpMailer(config.SMTP_URL, config.MAIL_FROM);
  const auth = createAuth({ db: db.db, config, mailer });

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

  mountAuthRoutes(adapter.getInstance(), auth);

  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.register({ config, logger, metrics, db, auth, mailer }),
    adapter,
    { bufferLogs: true },
  );
  app.useLogger(app.get(PinoNestLogger));
  return app;
}
