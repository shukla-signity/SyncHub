import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Auth } from './auth';

const DROP_REQUEST_HEADERS = new Set(['content-length', 'transfer-encoding', 'connection']);

/**
 * The only header Better Auth reads the client IP from (rate limits, session ip_address).
 * It is always overwritten with Fastify's `req.ip`, which honours TRUST_PROXY, so a value sent by
 * the caller (or a raw X-Forwarded-For) is never believed.
 */
export const CLIENT_IP_HEADER = 'x-synchub-client-ip';

export function toWebHeaders(raw: FastifyRequest['headers'], clientIp: string): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined || DROP_REQUEST_HEADERS.has(key)) continue;
    headers.set(key, Array.isArray(value) ? value.join(', ') : value);
  }
  headers.set(CLIENT_IP_HEADER, clientIp);
  return headers;
}

/** Hands every /api/auth/* request to Better Auth and copies its response back. */
export function mountAuthRoutes(fastify: FastifyInstance, auth: Auth): void {
  fastify.route({
    method: ['GET', 'POST'],
    url: '/api/auth/*',
    handler: async (req: FastifyRequest, reply: FastifyReply) => {
      const url = new URL(req.url, `${req.protocol}://${req.headers.host ?? 'localhost'}`);
      const hasBody = req.method !== 'GET' && req.method !== 'HEAD' && req.body !== undefined;
      const response = await auth.handler(
        new Request(url, {
          method: req.method,
          headers: toWebHeaders(req.headers, req.ip),
          body: hasBody ? JSON.stringify(req.body) : undefined,
        }),
      );
      reply.status(response.status);
      response.headers.forEach((value, key) => {
        if (key !== 'set-cookie') void reply.header(key, value);
      });
      const cookies = response.headers.getSetCookie();
      if (cookies.length > 0) void reply.header('set-cookie', cookies);
      return reply.send(response.body ? Buffer.from(await response.arrayBuffer()) : null);
    },
  });
}
