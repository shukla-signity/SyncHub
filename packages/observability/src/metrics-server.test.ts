import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { createMetrics } from './metrics';
import { startMetricsServer } from './metrics-server';

let server: Server | undefined;
afterEach(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())));

async function start(checks?: Record<string, () => Promise<unknown>>) {
  const state = { shuttingDown: false };
  const { registry } = createMetrics({ service: 'test' });
  server = await startMetricsServer({ host: '127.0.0.1', port: 0, registry, checks }, state);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const get = async (path: string) => {
    const res = await fetch(base + path);
    return { status: res.status, body: await res.text() };
  };
  return { state, get };
}

describe('metrics server', () => {
  it('reports each dependency on /readyz without details, and stays alive on /healthz', async () => {
    const { get } = await start({
      postgres: async () => 1,
      objectstore: () => Promise.reject(new Error('10.0.0.5 refused')),
    });
    const ready = await get('/readyz');
    expect(ready.status).toBe(503);
    expect(JSON.parse(ready.body)).toEqual({
      status: 'unavailable',
      checks: { postgres: 'ok', objectstore: 'failed' },
    });
    expect((await get('/healthz')).status).toBe(200);
  });

  it('is not ready while shutting down', async () => {
    const { state, get } = await start({ postgres: async () => 1 });
    expect((await get('/readyz')).status).toBe(200);
    state.shuttingDown = true;
    expect((await get('/readyz')).status).toBe(503);
  });

  it('has no /readyz without checks', async () => {
    expect((await (await start()).get('/readyz')).status).toBe(404);
  });
});
