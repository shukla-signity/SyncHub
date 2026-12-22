import { type DynamicModule, Module } from '@nestjs/common';
import type { Logger } from '@synchub/observability';
import { LoggerModule } from 'nestjs-pino';
import { randomUUID } from 'node:crypto';
import { API_CONFIG, type ApiConfig } from './config';
import { HealthController } from './health/health.controller';
import { HealthService } from './health/health.service';
import { MetricsController } from './metrics/metrics.controller';
import { METRICS, type ApiMetrics } from './metrics/metrics';

const QUIET_ROUTES = ['/healthz', '/readyz', '/metrics'];

type RawReq = { url?: string; originalUrl?: string };

/** Nest's Fastify middleware rewrites req.url; originalUrl holds the real path. */
function pathOf(req: RawReq): string {
  return (req.originalUrl ?? req.url ?? '').split('?')[0] ?? '';
}

@Module({})
export class AppModule {
  static register(deps: { config: ApiConfig; logger: Logger; metrics: ApiMetrics }): DynamicModule {
    return {
      module: AppModule,
      imports: [
        LoggerModule.forRoot({
          pinoHttp: {
            logger: deps.logger,
            // Fastify assigns req.id (honouring x-request-id, see bootstrap); reuse it.
            genReqId: (req) => (req as unknown as { id?: string }).id ?? randomUUID(),
            autoLogging: { ignore: (req) => QUIET_ROUTES.includes(pathOf(req)) },
            // Log only what is needed: never full headers or query strings
            // (OAuth callbacks carry ?code=, webhooks carry signatures).
            serializers: {
              req: (req: { id?: string; method?: string; url?: string; raw?: RawReq }) => ({
                id: req.id,
                method: req.method,
                path: pathOf(req.raw ?? req),
              }),
              res: (res: { statusCode?: number }) => ({ status_code: res.statusCode }),
            },
          },
        }),
      ],
      controllers: [HealthController, MetricsController],
      providers: [
        HealthService,
        { provide: API_CONFIG, useValue: deps.config },
        { provide: METRICS, useValue: deps.metrics },
      ],
    };
  }
}
