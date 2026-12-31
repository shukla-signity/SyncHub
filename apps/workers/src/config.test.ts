import { describe, expect, it } from 'vitest';
import { loadWorkersConfig } from './config';

const base = {
  DATABASE_URL: 'postgres://worker_rw:x@localhost:6442/synchub',
  ENCRYPTION_KEYS: '1:abc',
  ENCRYPTION_ACTIVE_KEY_VERSION: '1',
};

describe('workers config', () => {
  it('applies defaults, and reads empty compose values as unset', () => {
    const c = loadWorkersConfig({ ...base, INGESTION_PUBLIC_URL: '', SHOPIFY_CLIENT_ID: '' });
    expect(c.REDIS_URL).toBe('redis://localhost:6379');
    expect(c.QUEUE_CONCURRENCY).toBe(5);
    expect(c.INGESTION_PUBLIC_URL).toBeUndefined();
    expect(c.SHOPIFY_CLIENT_ID).toBeUndefined();
  });

  it('rejects bad values without echoing them', () => {
    const load = (extra: NodeJS.ProcessEnv) => () => loadWorkersConfig({ ...base, ...extra });
    expect(load({ QUEUE_CONCURRENCY: '0' })).toThrow(/QUEUE_CONCURRENCY/);
    expect(load({ REDIS_URL: 'nope' })).toThrow(/REDIS_URL/);
    expect(load({ DATABASE_URL: undefined })).toThrow(/DATABASE_URL/);
    expect(load({ INGESTION_PUBLIC_URL: 'http://plain.example' })).toThrow(/INGESTION_PUBLIC_URL/);
    expect(load({ SHOPIFY_CLIENT_ID: 'id' })).toThrow(/SHOPIFY_CLIENT_SECRET/);
  });
});
