import type { ApiConfig } from '../src/config';
import { loadApiConfig } from '../src/config';

/** Config for tests that never touch the database (the pool connects lazily). */
export function testConfig(overrides: Record<string, string> = {}): ApiConfig {
  return loadApiConfig({
    NODE_ENV: 'test',
    LOG_LEVEL: 'fatal',
    DATABASE_URL: 'postgres://app_rw:unused@127.0.0.1:1/unused',
    BETTER_AUTH_SECRET: 'test-secret-test-secret-test-secret-123456',
    ENCRYPTION_KEYS: `1:${Buffer.alloc(32, 7).toString('base64')}`,
    ENCRYPTION_ACTIVE_KEY_VERSION: '1',
    // Every inject() call comes from 127.0.0.1, so limits would trip the flow tests.
    // The rate-limit tests turn them back on explicitly.
    RATE_LIMITS: 'off',
    ...overrides,
  });
}
