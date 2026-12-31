import { describe, expect, it } from 'vitest';
import { loadRelayConfig } from './config';

describe('relay config', () => {
  it('needs a database and defaults the rest', () => {
    expect(() => loadRelayConfig({})).toThrow(/DATABASE_URL/);
    const c = loadRelayConfig({ DATABASE_URL: 'postgres://relay_rw:x@localhost/synchub' });
    expect(c).toMatchObject({ OUTBOX_BATCH_SIZE: 100, OUTBOX_POLL_INTERVAL_MS: 1000 });
  });
});
