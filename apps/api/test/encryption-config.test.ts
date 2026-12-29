import { describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap';
import { testConfig } from './env';

describe('encryption keys at boot', () => {
  it.each([
    ['missing', { ENCRYPTION_KEYS: '' }],
    ['the wrong length', { ENCRYPTION_KEYS: '1:c2hvcnQ=' }],
    ['without the active version', { ENCRYPTION_ACTIVE_KEY_VERSION: '2' }],
  ])('the api refuses to start when the key is %s', async (_label, overrides) => {
    await expect((async () => createApp(testConfig(overrides)))()).rejects.toThrow(
      /Invalid configuration/,
    );
  });
});

describe('Shopify credentials', () => {
  it('refuses to start with only one of the two', () => {
    expect(() => testConfig({ SHOPIFY_CLIENT_ID: 'id' })).toThrow(/SHOPIFY_CLIENT_SECRET/);
  });

  it('treats empty values, as compose passes them, as not configured', () => {
    const config = testConfig({ SHOPIFY_CLIENT_ID: '', SHOPIFY_CLIENT_SECRET: '' });
    expect(config.SHOPIFY_CLIENT_ID).toBeUndefined();
  });
});
