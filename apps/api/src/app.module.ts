import {
  type DynamicModule,
  Injectable,
  Inject,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import type { Keyring } from '@synchub/crypto';
import type { DbHandle } from '@synchub/db';
import type { Logger } from '@synchub/observability';
import { LoggerModule } from 'nestjs-pino';
import { randomUUID } from 'node:crypto';
import { API_CONFIG, type ApiConfig } from './config';
import { HealthController } from './health/health.controller';
import { DbReadiness } from './health/db-check';
import { HealthService } from './health/health.service';
import { MetricsController } from './metrics/metrics.controller';
import { METRICS, type ApiMetrics } from './metrics/metrics';

import { ApiKeysController } from './api-keys/api-keys.controller';
import { AuditController } from './audit/audit.controller';
import { AuditService } from './audit/audit.service';
import { ConnectionsController } from './connections/connections.controller';
import { CONNECTORS, type ConnectorRegistry, KEYRING } from './connections/connector-registry';
import { ConnectionsService } from './connections/connections.service';
import { OAuthService } from './connections/oauth.service';
import type { Auth } from './identity/auth';
import { AuthGuard } from './identity/auth.guard';
import type { Mailer } from './identity/mailer';
import { AUTH, DB, MAILER } from './identity/tokens';
import { TenantService } from './identity/tenant.service';
import { WhoAmIController } from './identity/whoami.controller';
import { MembersController } from './members/members.controller';
import { TenantsController } from './tenants/tenants.controller';

export const CONTROLLERS = [
  HealthController,
  MetricsController,
  TenantsController,
  MembersController,
  ApiKeysController,
  AuditController,
  ConnectionsController,
  WhoAmIController,
];

const QUIET_ROUTES = ['/healthz', '/readyz', '/metrics'];

type RawReq = { url?: string; originalUrl?: string };

/** Nest's Fastify middleware rewrites req.url; originalUrl holds the real path. */
function pathOf(req: RawReq): string {
  return (req.originalUrl ?? req.url ?? '').split('?')[0] ?? '';
}

/** Closes the database pool when the app shuts down. */
@Injectable()
class DbLifecycle implements OnApplicationShutdown {
  constructor(@Inject(DB) private readonly handle: DbHandle) {}
  async onApplicationShutdown(): Promise<void> {
    await this.handle.close();
  }
}

@Module({})
export class AppModule {
  static register(deps: {
    config: ApiConfig;
    logger: Logger;
    metrics: ApiMetrics;
    db: DbHandle;
    auth: Auth;
    mailer: Mailer;
    keyring: Keyring;
    connectors: ConnectorRegistry;
  }): DynamicModule {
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
      controllers: CONTROLLERS,
      providers: [
        HealthService,
        { provide: API_CONFIG, useValue: deps.config },
        { provide: METRICS, useValue: deps.metrics },
        { provide: DB, useValue: deps.db },
        { provide: AUTH, useValue: deps.auth },
        { provide: MAILER, useValue: deps.mailer },
        { provide: KEYRING, useValue: deps.keyring },
        { provide: CONNECTORS, useValue: deps.connectors },
        // Default-deny: every route must declare @Public, @Authenticated or @RequirePermission.
        { provide: APP_GUARD, useClass: AuthGuard },
        TenantService,
        AuditService,
        OAuthService,
        ConnectionsService,
        DbLifecycle,
        DbReadiness,
      ],
    };
  }
}
