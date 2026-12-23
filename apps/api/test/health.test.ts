import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/bootstrap';
import { testConfig } from './env';
import { postgresCheck } from '../src/health/db-check';
import { HealthService } from '../src/health/health.service';

describe('api health & metrics', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createApp(testConfig());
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

  it('GET /readyz returns 503 without exposing details when Postgres is unreachable', async () => {
    // The unit-test config points at 127.0.0.1:1, where nothing listens.
    const res = await app.inject({ method: 'GET', url: '/readyz' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ status: 'unavailable', checks: { postgres: 'unreachable' } });
    expect(res.body).not.toContain('127.0.0.1');
  });

  it('GET /readyz returns 200 when all checks pass', async () => {
    app.get(HealthService).register('postgres', async () => {});
    const res = await app.inject({ method: 'GET', url: '/readyz' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', checks: { postgres: 'ok' } });
  });

  it('GET /readyz returns 503 when a dependency fails', async () => {
    app.get(HealthService).register('postgres', async () => {
      throw new Error('connection refused');
    });
    const res = await app.inject({ method: 'GET', url: '/readyz' });
    expect(res.statusCode).toBe(503);
    expect(res.json().checks.postgres).toBe('connection refused');
  });

  it('the Postgres check times out on a hung database', async () => {
    const hung = { query: () => new Promise<never>(() => {}) };
    const warn = vi.fn();
    const check = postgresCheck(hung as never, { warn }, 20);
    await expect(check()).rejects.toThrow('timeout');
    expect(warn).toHaveBeenCalledOnce();
  });

  it('GET /metrics exposes request durations by route template', async () => {
    const res = await app.inject({ method: 'GET', url: '/metrics' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('http_request_duration_seconds');
    expect(res.body).toContain('route="/healthz"');
  });
});
