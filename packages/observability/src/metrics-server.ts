import { createServer, type Server } from 'node:http';
import type { Registry } from 'prom-client';

export interface MetricsServerState {
  shuttingDown: boolean;
}

/** Minimal HTTP server for Prometheus scraping and the Docker healthcheck. */
export function startMetricsServer(
  opts: { host: string; port: number; registry: Registry },
  state: MetricsServerState,
): Promise<Server> {
  const server = createServer((req, res) => {
    const path = (req.url ?? '').split('?')[0];
    if (path === '/metrics') {
      void opts.registry.metrics().then((body) => {
        res.writeHead(200, { 'content-type': opts.registry.contentType });
        res.end(body);
      });
    } else if (path === '/healthz') {
      const code = state.shuttingDown ? 503 : 200;
      res.writeHead(code, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ status: state.shuttingDown ? 'shutting_down' : 'ok' }));
    } else {
      res.writeHead(404).end();
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port, opts.host, () => resolve(server));
  });
}
