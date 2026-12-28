import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { API_CONFIG, type ApiConfig } from '../config';
import { METRICS, type ApiMetrics } from '../metrics/metrics';
import { CONNECTORS, type ConnectorRegistry } from './connector-registry';
import { type OAuthErrorCode, OAuthFlowError } from './oauth-error';

const GUARD_CODES: readonly OAuthErrorCode[] = ['mfa_required', 'user_required'];

/**
 * The callback is a page load, so every failure (the auth guard's included) sends the browser back
 * to the web app with a code instead of showing raw JSON.
 */
@Injectable()
@Catch()
export class CallbackRedirectFilter implements ExceptionFilter {
  private readonly log = new Logger('OAuth');

  constructor(
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    @Inject(METRICS) private readonly metrics: ApiMetrics,
    @Inject(CONNECTORS) private readonly connectors: ConnectorRegistry,
  ) {}

  async catch(err: unknown, host: ArgumentsHost): Promise<void> {
    const http = host.switchToHttp();
    const code = codeOf(err);
    if (code === 'internal_error') {
      // Name only: a database error message can repeat query parameters.
      this.log.error({
        msg: 'oauth callback failed',
        error_name: err instanceof Error ? err.name : 'unknown',
      });
    }
    const { provider = '' } = http.getRequest<FastifyRequest>().params as { provider?: string };
    this.metrics.oauthEvents.inc({
      // The path is caller-controlled, so only known providers become a label.
      provider: this.connectors.has(provider) ? provider : 'unknown',
      outcome: code,
    });
    const url = new URL('/integrations', this.config.WEB_ORIGIN);
    url.searchParams.set('error', code);
    await http
      .getResponse<FastifyReply>()
      .header('cache-control', 'no-store')
      .redirect(url.toString(), 303);
  }
}

function codeOf(err: unknown): OAuthErrorCode {
  if (err instanceof OAuthFlowError) return err.code;
  if (!(err instanceof HttpException)) return 'internal_error';
  if (err.getStatus() === 401) return 'session_expired';
  if (err.getStatus() !== 403) return 'internal_error';
  const { error } = err.getResponse() as { error?: OAuthErrorCode };
  return error && GUARD_CODES.includes(error) ? error : 'forbidden';
}
