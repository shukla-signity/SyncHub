import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap';
import { loadApiConfig } from '../src/config';

// Separate file on purpose: nestjs-pino keeps a process-wide root logger, so this
// must be the only app created in its test worker.
describe('request logging', () => {
  it('propagates x-request-id and logs path without query string or headers', async () => {
    const lines: Record<string, unknown>[] = [];
    const stream = new Writable({
      write(chunk, _e, cb) {
        lines.push(JSON.parse(chunk.toString()));
        cb();
      },
    });
    const app = await createApp(loadApiConfig({ NODE_ENV: 'test', LOG_LEVEL: 'info' }), stream);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    await app.inject({ method: 'GET', url: '/healthz' });
    await app.inject({
      method: 'GET',
      url: '/oauth/callback?code=secret-code',
      headers: { 'x-request-id': 'req-abc', authorization: 'Bearer t0ken' },
    });
    await app.close();

    const requestLogs = lines.filter((l) => l.msg === 'request completed');
    expect(requestLogs).toHaveLength(1); // /healthz is not logged
    const entry = JSON.stringify(requestLogs[0]);
    expect(requestLogs[0]).toMatchObject({ req: { id: 'req-abc', path: '/oauth/callback' } });
    expect(entry).not.toContain('secret-code');
    expect(entry).not.toContain('t0ken');
  });
});
