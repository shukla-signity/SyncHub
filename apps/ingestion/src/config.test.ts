import { describe, expect, it } from 'vitest';
import { loadIngestionConfig } from './config';

const env = {
  DATABASE_URL: 'postgres://ingestion_rw:x@localhost/synchub',
  S3_ENDPOINT: 'http://localhost:8333',
  S3_ACCESS_KEY_ID: 'k',
  S3_SECRET_ACCESS_KEY: 's',
};

describe('ingestion config', () => {
  it('names what is missing and defaults the rest', () => {
    expect(() => loadIngestionConfig({})).toThrow(/DATABASE_URL[\s\S]*S3_ENDPOINT/);
    expect(loadIngestionConfig(env)).toMatchObject({
      PORT: 3200,
      METRICS_PORT: 3201,
      S3_BUCKET: 'synchub-raw',
      WEBHOOK_MAX_BYTES: 10 * 1024 * 1024,
      WEBHOOK_MAX_IN_FLIGHT: 50,
    });
  });

  it('refuses half a Shopify app', () => {
    expect(() => loadIngestionConfig({ ...env, SHOPIFY_CLIENT_ID: 'id' })).toThrow(
      /SHOPIFY_CLIENT_SECRET/,
    );
  });
});
