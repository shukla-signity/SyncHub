import { describe, expect, it } from 'vitest';
import { rawKey } from './store';

const event = {
  provider: 'shopify',
  accountRef: 'a.myshopify.com',
  providerEventId: 'evt-1',
  occurredAt: new Date('2026-12-31T23:59:59Z'),
};

describe('rawKey', () => {
  it("uses the provider's date in UTC, so a retry next month gives the same key", () => {
    const retry = new Date('2027-01-01T03:00:00Z');
    expect(rawKey(event, retry)).toBe('raw/shopify/a.myshopify.com/2026/12/evt-1.json');
  });

  it('falls back to our date', () => {
    const now = new Date('2027-01-05T00:00:00Z');
    expect(rawKey({ ...event, occurredAt: undefined }, now)).toContain('/2027/01/');
  });

  it('keeps every part inside its own segment', () => {
    const key = rawKey({ ...event, accountRef: '..', providerEventId: '../../b?c#d' });
    expect(key).toBe('raw/shopify/%2E%2E/2026/12/..%2F..%2Fb%3Fc%23d.json');
    expect(key.split('/')).toHaveLength(6);
  });
});
