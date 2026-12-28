import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';
import { ConfigError } from '@synchub/config';
import { describe, expect, it } from 'vitest';
import { createKeyring } from './keyring';

const K1 = randomBytes(32).toString('base64');
const K2 = randomBytes(32).toString('base64');
const env = (keys: string, active = '1') => ({
  ENCRYPTION_KEYS: keys,
  ENCRYPTION_ACTIVE_KEY_VERSION: active,
});

describe('createKeyring', () => {
  it('loads several versions', () => {
    const ring = createKeyring(env(`2:${K2}, 1:${K1}`, '2'));
    expect(ring.versions).toEqual([1, 2]);
    expect(ring.activeVersion).toBe(2);
  });

  it('reads ENCRYPTION_KEYS_FILE (Docker secrets)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'keyring-'));
    try {
      const file = join(dir, 'keys');
      writeFileSync(file, `1:${K1}\n`);
      const ring = createKeyring({
        ENCRYPTION_KEYS_FILE: file,
        ENCRYPTION_ACTIVE_KEY_VERSION: '1',
      });
      expect(ring.versions).toEqual([1]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each([
    ['no keys', env('')],
    ['16-byte key', env(`1:${randomBytes(16).toString('base64')}`)],
    ['33-byte key', env(`1:${randomBytes(33).toString('base64')}`)],
    ['not base64', env('1:!!!not-base64!!!')],
    ['unpadded base64', env(`1:${K1.replace(/=+$/, '')}`)],
    ['no version', env(K1)],
    ['version 0', env(`0:${K1}`)],
    ['trailing comma', env(`1:${K1},`)],
    ['duplicate version', env(`1:${K1},1:${K2}`)],
    ['same key twice', env(`1:${K1},2:${K1}`)],
    ['missing active version', env(`1:${K1}`, '2')],
    ['non-numeric active version', env(`1:${K1}`, 'latest')],
    ['nothing set', {}],
  ])('refuses to start: %s', (_label, bad) => {
    expect(() => createKeyring(bad)).toThrow(ConfigError);
  });

  it('never puts key material in the error', () => {
    for (const bad of [env(K1), env(`1:${K1},1:${K2}`), env(`1:${K1},2:${K1}`)]) {
      let message = '';
      try {
        createKeyring(bad);
      } catch (err) {
        message = (err as Error).message;
      }
      expect(message).not.toBe('');
      expect(message).not.toContain(K1.slice(0, 12));
      expect(message).not.toContain(K2.slice(0, 12));
    }
  });

  it('serialises and inspects as versions only', () => {
    const ring = createKeyring(env(`1:${K1},2:${K2}`, '2'));
    const expected = '[Keyring v1,v2 active=2]';
    expect(String(ring)).toBe(expected);
    expect(JSON.stringify({ ring })).toBe(`{"ring":"${expected}"}`);
    expect(inspect({ ring }, { depth: 10, showHidden: true })).not.toContain('KeyObject');
    expect(inspect(ring)).toBe(expected);
  });
});
