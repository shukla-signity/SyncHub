import { createServer, type Server } from 'node:http';
import type { Registry } from 'prom-client';

export interface MetricsServerState {
  shuttingDown: boolean;
}

export interface MetricsServerOptions {
  host: string;
  port: number;
  registry: Registry;
  /** Dependencies reported by /readyz, by name. Without any there is no /readyz. */
  checks?: Readonly<Record<string, () => Promise<unknown>>>;
}

const CHECK_TIMEOUT_MS = 2000;

/**
 * Minimal HTTP server for Prometheus scraping and the Docker healthcheck. /healthz only says the
 * process is up: a dependency outage must not restart it. /readyz reports the dependencies.
 */
export function startMetricsServer(
  opts: MetricsServerOptions,
  state: MetricsServerState,
): Promise<Server> {
  const { checks } = opts;
  const server = createServer((req, res) => {
    const json = (code: number, body: unknown) => {
      res.writeHead(code, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    const path = (req.url ?? '').split('?')[0];
    if (path === '/metrics') {
      void opts.registry.metrics().then((body) => {
        res.writeHead(200, { 'content-type': opts.registry.contentType });
        res.end(body);
      });
    } else if (path === '/healthz' || (path === '/readyz' && checks && state.shuttingDown)) {
      json(state.shuttingDown ? 503 : 200, { status: state.shuttingDown ? 'shutting_down' : 'ok' });
    } else if (path === '/readyz' && checks) {
      void runChecks(checks).then((results) => {
        const ok = Object.values(results).every((r) => r === 'ok');
        json(ok ? 200 : 503, { status: ok ? 'ok' : 'unavailable', checks: results });
      });
    } else {
      res.writeHead(404).end();
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port, opts.host, () => resolve(server));
  });
}

async function runChecks(
  checks: Readonly<Record<string, () => Promise<unknown>>>,
): Promise<Record<string, 'ok' | 'failed'>> {
  const entries = Object.entries(checks).map(async ([name, check]) => {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), CHECK_TIMEOUT_MS);
    });
    try {
      await Promise.race([check(), timeout]);
      return [name, 'ok'] as const;
    } catch {
      return [name, 'failed'] as const;
    } finally {
      clearTimeout(timer);
    }
  });
  return Object.fromEntries(await Promise.all(entries));
}
