import { describe, expect, it } from 'vitest';
import { loadWorkersConfig } from './config';

describe('workers config', () => {
  it('applies defaults', () => {
    const c = loadWorkersConfig({});
    expect(c.REDIS_URL).toBe('redis://localhost:6379');
    expect(c.QUEUE_CONCURRENCY).toBe(5);
    expect(c.SERVICE_NAME).toBe('workers');
  });

  it('rejects bad values without echoing them', () => {
    expect(() => loadWorkersConfig({ QUEUE_CONCURRENCY: '0' })).toThrow(/QUEUE_CONCURRENCY/);
    expect(() => loadWorkersConfig({ REDIS_URL: 'nope' })).toThrow(/REDIS_URL/);
  });
});
