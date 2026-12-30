import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Res,
  UseFilters,
} from '@nestjs/common';
import { z } from '@synchub/config';
import type { FastifyReply } from 'fastify';
import { API_CONFIG, type ApiConfig } from '../config';
import { CurrentPrincipal, type Principal, RequirePermission } from '../identity/principal';
import { parse } from '../identity/validation';
import { METRICS, type ApiMetrics } from '../metrics/metrics';
import { CallbackRedirectFilter } from './callback-redirect.filter';
import { ConnectionsService } from './connections.service';
import { OAuthFlowError } from './oauth-error';
import { OAuthService } from './oauth.service';

const startBody = z.object({ accountRef: z.string().trim().min(1).max(255).optional() });
/** Repeated parameters arrive as arrays and are refused. */
const callbackQuery = z
  .record(z.string().max(64), z.string().max(2048))
  .refine((q) => Object.keys(q).length <= 20);

@Controller('v1/connections')
export class ConnectionsController {
  constructor(
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    @Inject(METRICS) private readonly metrics: ApiMetrics,
    private readonly oauth: OAuthService,
    private readonly connections: ConnectionsService,
  ) {}

  @Get()
  @Header('cache-control', 'no-store')
  @RequirePermission('connections:read')
  list(@CurrentPrincipal() p: Principal) {
    return this.connections.list(p);
  }

  @Post(':provider/start')
  @HttpCode(200)
  @Header('cache-control', 'no-store')
  @RequirePermission('connections:write')
  async start(
    @CurrentPrincipal() p: Principal,
    @Param('provider') provider: string,
    @Body() body: unknown,
  ) {
    requireUser(p);
    const { accountRef } = parse(startBody, body ?? {});
    const url = await this.oauth.start(p, provider, accountRef);
    this.metrics.oauthEvents.inc({ provider, outcome: 'started' });
    return { url };
  }

  /** The provider sends the browser here. Always answers with a redirect to the web app. */
  @Get(':provider/callback')
  @RequirePermission('connections:write')
  @UseFilters(CallbackRedirectFilter)
  async callback(
    @CurrentPrincipal() p: Principal,
    @Param('provider') provider: string,
    @Query() query: unknown,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    requireUser(p);
    const parsed = callbackQuery.safeParse(query);
    if (!parsed.success) throw new OAuthFlowError('invalid_callback');
    await this.oauth.complete(p, provider, parsed.data);

    this.metrics.oauthEvents.inc({ provider, outcome: 'connected' });
    const url = new URL('/integrations', this.config.WEB_ORIGIN);
    url.searchParams.set('connected', provider);
    await reply.header('cache-control', 'no-store').redirect(url.toString(), 303);
  }
}

/** Connecting is a browser flow tied to a person, so an API key cannot do it. */
function requireUser(p: Principal): void {
  if (p.type !== 'user') throw new ForbiddenException({ error: 'user_required' });
}
