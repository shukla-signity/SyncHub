import { Writable } from 'node:stream';
import { createLogger } from '@synchub/observability';
import { describe, expect, it } from 'vitest';
import { processHello } from './hello';

function capture() {
  const lines: Record<string, unknown>[] = [];
  const dest = new Writable({
    write(chunk, _enc, cb) {
      lines.push(JSON.parse(String(chunk)));
      cb();
    },
  });
  const logger = createLogger({ service: 't', version: '0', env: 'test' }, dest);
  return { logger, lines };
}

describe('processHello', () => {
  it('greets and logs with job_id, attempt and tenant_id', async () => {
    const { logger, lines } = capture();
    const out = await processHello(
      { id: 'j1', data: { name: 'Ada', tenant_id: 't-1' }, attemptsMade: 0 },
      logger,
    );
    expect(out.greeting).toBe('Hello, Ada!');
    expect(lines[0]).toMatchObject({ job_id: 'j1', attempt: 1, tenant_id: 't-1' });
  });

  it('defaults the name', async () => {
    const { logger } = capture();
    const out = await processHello({ id: '2', data: {}, attemptsMade: 1 }, logger);
    expect(out.greeting).toBe('Hello, world!');
  });

  it('rejects an invalid payload', async () => {
    const { logger } = capture();
    await expect(
      processHello({ id: '3', data: { name: 5 }, attemptsMade: 0 }, logger),
    ).rejects.toThrow();
  });
});
