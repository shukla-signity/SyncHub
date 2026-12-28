import { createCipheriv, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decrypt, encrypt, keyVersionOf, MAX_PLAINTEXT_BYTES, rewrap } from './envelope';
import { CryptoError, type CryptoErrorCode } from './errors';
import { createKeyring } from './keyring';

const K1 = randomBytes(32);
const K2 = randomBytes(32);
const ring = (spec: Record<number, Buffer>, active: number) =>
  createKeyring({
    ENCRYPTION_KEYS: Object.entries(spec)
      .map(([v, k]) => `${v}:${k.toString('base64')}`)
      .join(','),
    ENCRYPTION_ACTIVE_KEY_VERSION: String(active),
  });

const v1 = ring({ 1: K1 }, 1);
const AAD = 'tenant:t1|connection:c1|access_token';
const TOKEN = 'shpat_0123456789abcdef';

function codeOf(fn: () => unknown): CryptoErrorCode {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(CryptoError);
    expect((err as Error).message).not.toContain(TOKEN);
    return (err as CryptoError).code;
  }
  throw new Error('expected a CryptoError');
}

/** Flips one bit in one of the dot-separated binary parts (indexes 2..7). */
function tamper(envelope: string, index: number): string {
  const parts = envelope.split('.');
  const bytes = Buffer.from(parts[index]!, 'base64url');
  bytes[0]! ^= 1;
  parts[index] = bytes.toString('base64url');
  return parts.join('.');
}

describe('round trip', () => {
  it.each([
    ['token', TOKEN],
    ['unicode', 'pässwörd-密码-🔑'],
    ['empty', ''],
    ['at the size limit', 'x'.repeat(MAX_PLAINTEXT_BYTES)],
  ])('%s', (_label, text) => {
    expect(decrypt(v1, encrypt(v1, text, AAD), AAD)).toBe(text);
  });

  it('gives a different envelope every time and hides the plaintext', () => {
    const a = encrypt(v1, TOKEN, AAD);
    const b = encrypt(v1, TOKEN, AAD);
    expect(a).not.toBe(b);
    expect(a).not.toContain(Buffer.from(TOKEN).toString('base64url'));
    // New DEK and new IV, not only one of the two.
    expect(a.split('.')[2]).not.toBe(b.split('.')[2]);
    expect(a.split('.')[5]).not.toBe(b.split('.')[5]);
  });

  it('refuses plaintext over the limit, counted in bytes', () => {
    expect(codeOf(() => encrypt(v1, 'é'.repeat(MAX_PLAINTEXT_BYTES), AAD))).toBe('too_large');
  });
});

describe('tampering', () => {
  const envelope = encrypt(v1, TOKEN, AAD);

  it.each([
    ['wrapped DEK', 2],
    ['DEK IV', 3],
    ['DEK tag', 4],
    ['IV', 5],
    ['tag', 6],
    ['ciphertext', 7],
  ])('one flipped bit in the %s fails', (_label, index) => {
    expect(codeOf(() => decrypt(v1, tamper(envelope, index), AAD))).toBe('auth_failed');
  });

  it('a relabelled key version fails even if both keys exist', () => {
    const both = ring({ 1: K1, 2: K2 }, 1);
    const relabelled = envelope.replace(/^v1\.1\./, 'v1.2.');
    expect(codeOf(() => decrypt(both, relabelled, AAD))).toBe('auth_failed');
  });

  it('wrong key bytes under the right version fail', () => {
    expect(codeOf(() => decrypt(ring({ 1: K2 }, 1), envelope, AAD))).toBe('auth_failed');
  });
});

describe('AAD binds a secret to its row', () => {
  const envelope = encrypt(v1, TOKEN, AAD);

  it.each([
    'tenant:t2|connection:c1|access_token',
    'tenant:t1|connection:c2|access_token',
    'tenant:t1|connection:c1|refresh_token',
  ])('rejects %s', (other) => {
    expect(codeOf(() => decrypt(v1, envelope, other))).toBe('auth_failed');
  });

  it('requires an AAD', () => {
    expect(codeOf(() => encrypt(v1, TOKEN, ''))).toBe('invalid_input');
    expect(codeOf(() => decrypt(v1, envelope, ''))).toBe('invalid_input');
  });
});

describe('key rotation', () => {
  const old = encrypt(v1, TOKEN, AAD);
  const during = ring({ 1: K1, 2: K2 }, 2);
  const after = ring({ 2: K2 }, 2);

  it('still reads old envelopes while both keys are loaded', () => {
    expect(decrypt(during, old, AAD)).toBe(TOKEN);
    expect(keyVersionOf(old)).toBe(1);
  });

  it('writes new envelopes under the active key', () => {
    expect(keyVersionOf(encrypt(during, TOKEN, AAD))).toBe(2);
  });

  it('rewrap moves the DEK to the new key and leaves the ciphertext alone', () => {
    const moved = rewrap(during, old);
    expect(keyVersionOf(moved)).toBe(2);
    expect(moved.split('.').slice(5)).toEqual(old.split('.').slice(5));
    expect(decrypt(after, moved, AAD)).toBe(TOKEN);
    expect(rewrap(during, moved)).toBe(moved);
  });

  it('removing the old key too early is a clear error', () => {
    expect(codeOf(() => decrypt(after, old, AAD))).toBe('unknown_key_version');
    expect(codeOf(() => rewrap(after, old))).toBe('unknown_key_version');
  });
});

describe('malformed envelopes', () => {
  const good = encrypt(v1, TOKEN, AAD);
  const withPart = (i: number, value: string) =>
    good
      .split('.')
      .map((p, n) => (n === i ? value : p))
      .join('.');

  it.each([
    ['empty string', ''],
    ['plain text', TOKEN],
    ['unknown format', good.replace(/^v1/, 'v2')],
    ['too few parts', good.split('.').slice(0, 7).join('.')],
    ['too many parts', `${good}.AA`],
    ['bad key version', withPart(1, 'x')],
    ['characters outside base64url', withPart(7, '!!!!')],
    ['truncated auth tag', withPart(6, randomBytes(4).toString('base64url'))],
    ['short IV', withPart(5, randomBytes(8).toString('base64url'))],
    ['short wrapped DEK', withPart(2, randomBytes(16).toString('base64url'))],
  ])('%s', (_label, bad) => {
    expect(codeOf(() => decrypt(v1, bad, AAD))).toBe('malformed');
  });
});

describe('format', () => {
  it('reads an envelope built by hand from the documented layout', () => {
    const gcm = (key: Buffer, data: Buffer, aad: string) => {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(Buffer.from(aad));
      const out = Buffer.concat([cipher.update(data), cipher.final()]);
      return { iv, out, tag: cipher.getAuthTag() };
    };
    const dek = randomBytes(32);
    const body = gcm(dek, Buffer.from(TOKEN), `v1|data|${AAD}`);
    const wrapped = gcm(K1, dek, 'v1|dek|1');
    const parts = [wrapped.out, wrapped.iv, wrapped.tag, body.iv, body.tag, body.out];
    const envelope = ['v1', '1', ...parts.map((p) => p.toString('base64url'))].join('.');

    expect(decrypt(v1, envelope, AAD)).toBe(TOKEN);
  });
});
