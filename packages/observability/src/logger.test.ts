import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createLogger, withContext } from './logger';

function capture() {
  const lines: Record<string, unknown>[] = [];
  const stream = new Writable({
    write(chunk, _enc, cb) {
      lines.push(JSON.parse(chunk.toString()));
      cb();
    },
  });
  return { lines, stream };
}

describe('createLogger', () => {
  const opts = { service: 'test', version: '1.2.3', env: 'test' };

  it('writes structured JSON with standard base fields', () => {
    const { lines, stream } = capture();
    createLogger(opts, stream).info('hello');
    expect(lines[0]).toMatchObject({
      level: 'info',
      service: 'test',
      version: '1.2.3',
      msg: 'hello',
    });
    expect(typeof lines[0]?.time).toBe('string');
  });

  it('redacts secrets and PII', () => {
    const { lines, stream } = capture();
    createLogger(opts, stream).info(
      { access_token: 'shpat_123', customer: { email: 'a@b.com', name: 'Ann' }, password: 'x' },
      'connected',
    );
    const line = JSON.stringify(lines[0]);
    expect(line).not.toContain('shpat_123');
    expect(line).not.toContain('a@b.com');
    expect(line).toContain('[REDACTED]');
    expect(line).toContain('Ann');
  });

  it('adds tenant/job context through child loggers', () => {
    const { lines, stream } = capture();
    withContext(createLogger(opts, stream), { tenant_id: 't1', job_id: 'j1' }).warn('retry');
    expect(lines[0]).toMatchObject({ tenant_id: 't1', job_id: 'j1', level: 'warn' });
  });
});
