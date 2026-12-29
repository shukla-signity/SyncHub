import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { randomUUID } from 'node:crypto';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import type { Connector } from '@synchub/connector-sdk';
import { createShopifyConnector } from '@synchub/connector-shopify';
import { createKeyring } from '@synchub/crypto';
import { createDb } from '@synchub/db';
import { createLogger } from '@synchub/observability';
import { Logger as PinoNestLogger } from 'nestjs-pino';
import type { DestinationStream } from 'pino';
import { AppModule } from './app.module';
import type { ApiConfig } from './config';
import { createRegistry } from './connections/connector-registry';
import { createAuth } from './identity/auth';
import { mountAuthRoutes } from './identity/fastify-auth-route';
import { registerHttpHardening } from './http-hardening';
import { createSmtpMailer, type Mailer } from './identity/mailer';
import { buildApiMetrics } from './metrics/metrics';

/** Real connectors, one line each as they are built. One without credentials is left out. */
function configuredConnectors(config: ApiConfig): Connector[] {
  const { SHOPIFY_CLIENT_ID: clientId, SHOPIFY_CLIENT_SECRET: clientSecret } = config;
  return clientId && clientSecret ? [createShopifyConnector({ clientId, clientSecret })] : [];
}

/** Builds the app without listening, so tests and main share one code path. */
export async function createApp(
  config: ApiConfig,
  logDestination?: DestinationStream,
  overrides: { mailer?: Mailer; connectors?: readonly Connector[] } = {},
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
  // Built before anything else opens: a bad key must stop the boot, not the first connect.
  const keyring = createKeyring({
    ENCRYPTION_KEYS: config.ENCRYPTION_KEYS,
    ENCRYPTION_ACTIVE_KEY_VERSION: String(config.ENCRYPTION_ACTIVE_KEY_VERSION),
  });
  const connectors = createRegistry(overrides.connectors ?? configuredConnectors(config));
  const metrics = buildApiMetrics(config.SERVICE_NAME);
  // The pool connects lazily, so building the app does not need a reachable database.
  const db = createDb(config.DATABASE_URL);
  const mailer = overrides.mailer ?? createSmtpMailer(config.SMTP_URL, config.MAIL_FROM);
  const auth = createAuth({ db: db.db, config, mailer });

  const adapter = new FastifyAdapter({
    bodyLimit: 1_048_576,
    // Only these hops may set X-Forwarded-For; req.ip is then the real client (used for rate limits).
    trustProxy: config.TRUST_PROXY,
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

  // Awaited so the hooks are in place before any route is added (Better Auth's included).
  await registerHttpHardening(adapter.getInstance(), config);
  mountAuthRoutes(adapter.getInstance(), auth);

  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.register({ config, logger, metrics, db, auth, mailer, keyring, connectors }),
    adapter,
    { bufferLogs: true },
  );
  app.useLogger(app.get(PinoNestLogger));
  return app;
}
