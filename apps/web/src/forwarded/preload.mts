/**
 * Loaded with `node --import` before the Next server starts (Docker CMD and `pnpm dev`).
 * Every HTTP server created afterwards gets a first `request` listener that rebuilds the proxy
 * headers (see client-ip.ts), so no request reaches Next with a client-chosen X-Forwarded-For.
 * Node runs this TypeScript directly (type stripping), so it needs no build step.
 */
import http from 'node:http';
import { normalizeForwardedHeaders, type NormalizeOptions } from './client-ip.mts';

const options: NormalizeOptions = {
  clientIpHeader: process.env.CLIENT_IP_HEADER?.trim().toLowerCase() || undefined,
};

const createServer = http.createServer;

function createNormalizingServer(this: unknown, ...args: unknown[]): http.Server {
  const server = (createServer as (...a: unknown[]) => http.Server).apply(this, args);
  // prependListener: runs before Next's own listener, which createServer registered above.
  server.prependListener('request', (req: http.IncomingMessage) => {
    normalizeForwardedHeaders(req.socket.remoteAddress, req.headers, options);
  });
  return server;
}

http.createServer = createNormalizingServer as typeof http.createServer;
