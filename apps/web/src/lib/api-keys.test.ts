import { describe, expect, it } from 'vitest';
import { createKeySchema, keyStatus, toCreateBody, type ApiKeyRow } from './api-keys';

const key = (over: Partial<ApiKeyRow> = {}): ApiKeyRow => ({
  id: 'k1',
  name: 'CI',
  prefix: 'sh_abcd',
  scopes: ['data:read'],
  lastUsedAt: null,
  expiresAt: null,
  revokedAt: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  ...over,
});

describe('createKeySchema', () => {
  const ok = { name: 'CI', scopes: ['data:read'], expiresInDays: '' };

  it('accepts a name, a scope and no expiry', () => {
    expect(createKeySchema.safeParse(ok).success).toBe(true);
  });

  it('needs a name and at least one scope', () => {
    expect(createKeySchema.safeParse({ ...ok, name: '  ' }).success).toBe(false);
    expect(createKeySchema.safeParse({ ...ok, scopes: [] }).success).toBe(false);
  });

  it('rejects scopes the api does not know', () => {
    expect(createKeySchema.safeParse({ ...ok, scopes: ['admin:all'] }).success).toBe(false);
  });

  it.each(['0', '366', '-1', '1.5', 'abc'])('rejects expiry %s', (v) => {
    expect(createKeySchema.safeParse({ ...ok, expiresInDays: v }).success).toBe(false);
  });

  it.each(['1', '30', '365'])('accepts expiry %s', (v) => {
    expect(createKeySchema.safeParse({ ...ok, expiresInDays: v }).success).toBe(true);
  });
});

describe('toCreateBody', () => {
  it('omits expiresInDays when empty and sends a number otherwise', () => {
    expect(toCreateBody({ name: 'a', scopes: ['data:read'], expiresInDays: '' })).toEqual({
      name: 'a',
      scopes: ['data:read'],
    });
    expect(toCreateBody({ name: 'a', scopes: ['data:read'], expiresInDays: '30' })).toEqual({
      name: 'a',
      scopes: ['data:read'],
      expiresInDays: 30,
    });
  });
});

describe('keyStatus', () => {
  const now = new Date('2026-12-23T00:00:00Z');
  it('is revoked, expired or active', () => {
    expect(keyStatus(key({ revokedAt: '2026-12-10T00:00:00Z' }), now)).toBe('revoked');
    expect(keyStatus(key({ expiresAt: '2026-12-22T00:00:00Z' }), now)).toBe('expired');
    expect(keyStatus(key({ expiresAt: '2027-01-01T00:00:00Z' }), now)).toBe('active');
    expect(keyStatus(key(), now)).toBe('active');
  });
  it('revoked wins over expired', () => {
    expect(
      keyStatus(key({ revokedAt: '2026-12-10T00:00:00Z', expiresAt: '2026-12-11T00:00:00Z' }), now),
    ).toBe('revoked');
  });
});
