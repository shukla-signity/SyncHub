import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { HttpException } from '@nestjs/common';
import type { FastifyInstance } from 'fastify';
import type { ApiConfig } from './config';

/** Routes outside /v1 that the global rate limit must never touch (probes and scrapes). */
function isRateLimited(url: string): boolean {
  return url.startsWith('/v1/');
}

/**
 * Transport-level protections, registered on the raw Fastify instance so they cover every route,
 * including the Better Auth bridge at /api/auth/*:
 * - CORS: only WEB_ORIGIN, with credentials. The web app goes through a same-origin proxy, so this
 *   is defence in depth for any direct browser call.
 * - Security headers (helmet) tuned for a JSON API: nothing here is meant to render in a browser.
 * - A per-IP limit on /v1/*. Auth routes have stricter limits inside Better Auth.
 */
export async function registerHttpHardening(
  fastify: FastifyInstance,
  config: ApiConfig,
): Promise<void> {
  await fastify.register(cors, {
    // An array (not a string) so the header is echoed only for a matching origin.
    origin: [config.WEB_ORIGIN],
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['content-type', 'x-request-id'],
    exposedHeaders: ['x-request-id'],
    maxAge: 600,
  });

  await fastify.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
    },
    crossOriginResourcePolicy: { policy: 'same-origin' },
    referrerPolicy: { policy: 'no-referrer' },
  });

  if (config.RATE_LIMITS === 'on') {
    await fastify.register(rateLimit, {
      global: true,
      max: config.API_RATE_LIMIT_PER_MIN,
      timeWindow: '1 minute',
      // Keyed by req.ip, which honours TRUST_PROXY. Memory store: per instance (ADR-020).
      allowList: (req) => !isRateLimited(req.url),
      // Nest's exception filter handles errors thrown from Fastify hooks too, and turns anything
      // that is not an HttpException into a 500, so the 429 must be an HttpException.
      errorResponseBuilder: (_req, ctx) =>
        new HttpException(
          { error: 'rate_limited', retryAfterSeconds: Math.ceil(ctx.ttl / 1000) },
          ctx.statusCode,
        ),
    });
  }
}
