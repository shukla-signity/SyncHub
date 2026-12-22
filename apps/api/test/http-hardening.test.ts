import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap';
import { CLIENT_IP_HEADER, toWebHeaders } from '../src/identity/fastify-auth-route';
import { testConfig } from './env';

const WEB = 'http://localhost:3002';

async function start(overrides: Record<string, string> = {}): Promise<NestFastifyApplication> {
  const app = await createApp(testConfig({ WEB_ORIGIN: WEB, ...overrides }));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

describe('CORS and security headers', () => {
  let app: NestFastifyApplication;
  beforeAll(async () => {
    app = await start();
  });
  afterAll(async () => {
    await app.close();
  });

  const preflight = (origin: string, url = '/v1/me') =>
    app.inject({
      method: 'OPTIONS',
      url,
      headers: { origin, 'access-control-request-method': 'POST' },
    });

  it('allows a preflight from WEB_ORIGIN with credentials', async () => {
    for (const url of ['/v1/me', '/api/auth/sign-in/email']) {
      const res = await preflight(WEB, url);
      expect(res.statusCode).toBe(204);
      expect(res.headers['access-control-allow-origin']).toBe(WEB);
      expect(res.headers['access-control-allow-credentials']).toBe('true');
    }
  });

  it('does not allow any other origin', async () => {
    for (const origin of ['https://evil.example', 'http://localhost:3002.evil.example']) {
      const res = await preflight(origin);
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    }
    const simple = await app.inject({
      method: 'GET',
      url: '/healthz',
      headers: { origin: 'https://evil.example' },
    });
    expect(simple.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('sends security headers on api and auth routes', async () => {
    for (const url of ['/healthz', '/v1/me', '/api/auth/ok']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.headers['content-security-policy']).toBe(
        "default-src 'none';frame-ancestors 'none'",
      );
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
      expect(res.headers['referrer-policy']).toBe('no-referrer');
      expect(res.headers['strict-transport-security']).toContain('max-age=');
      expect(res.headers['x-powered-by']).toBeUndefined();
    }
  });
});

describe('client IP for Better Auth', () => {
  it('always replaces a caller-supplied client IP header with the resolved one', () => {
    const headers = toWebHeaders(
      { [CLIENT_IP_HEADER]: '1.2.3.4', 'x-forwarded-for': '5.6.7.8', host: 'api' },
      '203.0.113.9',
    );
    expect(headers.get(CLIENT_IP_HEADER)).toBe('203.0.113.9');
  });
});

describe('/v1 rate limit and trusted proxies', () => {
  let app: NestFastifyApplication;
  beforeAll(async () => {
    // Only 10.0.0.0/8 is a trusted proxy here, so 127.0.0.1 counts as a direct client.
    app = await start({
      RATE_LIMITS: 'on',
      API_RATE_LIMIT_PER_MIN: '10',
      TRUST_PROXY: '10.0.0.0/8',
    });
  });
  afterAll(async () => {
    await app.close();
  });

  const hit = (remoteAddress: string, forwardedFor?: string, url = '/v1/me') =>
    app.inject({
      method: 'GET',
      url,
      remoteAddress,
      headers: forwardedFor ? { 'x-forwarded-for': forwardedFor } : {},
    });

  it('returns 429 after the limit, and a faked X-Forwarded-For does not reset it', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 12; i++)
      codes.push((await hit('203.0.113.9', `198.51.100.${i}`)).statusCode);
    expect(codes.slice(0, 10).every((c) => c === 401)).toBe(true);
    expect(codes.slice(10)).toEqual([429, 429]);
    const res = await hit('203.0.113.9');
    expect(res.json()).toMatchObject({ error: 'rate_limited' });
    expect(res.headers['retry-after']).toBeDefined();
  });

  it('counts clients behind a trusted proxy separately', async () => {
    for (let i = 0; i < 12; i++) {
      expect((await hit('10.0.0.5', `198.51.100.${i}`)).statusCode).toBe(401);
    }
  });

  it('never limits health probes or metrics', async () => {
    for (let i = 0; i < 15; i++) {
      expect((await hit('192.0.2.1', undefined, '/healthz')).statusCode).toBe(200);
    }
  });
});
