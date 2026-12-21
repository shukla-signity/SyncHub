import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap';
import { loadApiConfig } from '../src/config';
import { HealthService } from '../src/health/health.service';

describe('api health & metrics', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createApp(loadApiConfig({ NODE_ENV: 'test', LOG_LEVEL: 'fatal' }));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /healthz returns 200', async () => {
    const res = await app.inject({ method: 'GET', url: '/healthz' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
  });

  it('GET /readyz returns 200 when all checks pass', async () => {
    const res = await app.inject({ method: 'GET', url: '/readyz' });
    expect(res.statusCode).toBe(200);
  });

  it('GET /readyz returns 503 when a dependency fails', async () => {
    app.get(HealthService).register('postgres', async () => {
      throw new Error('connection refused');
    });
    const res = await app.inject({ method: 'GET', url: '/readyz' });
    expect(res.statusCode).toBe(503);
    expect(res.json().checks.postgres).toBe('connection refused');
  });

  it('GET /metrics exposes request durations by route template', async () => {
    const res = await app.inject({ method: 'GET', url: '/metrics' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('http_request_duration_seconds');
    expect(res.body).toContain('route="/healthz"');
  });
});
