import { createSecretKey, type KeyObject } from 'node:crypto';
import { inspect } from 'node:util';
import { ConfigError, loadConfig, z } from '@synchub/config';
import { CryptoError } from './errors';

export const KEY_BYTES = 32;

const keyringEnvSchema = z.object({
  /** "1:<base64 of 32 bytes>,2:<base64>". Supports ENCRYPTION_KEYS_FILE (Docker secrets). */
  ENCRYPTION_KEYS: z.string().min(1),
  /** Key used for everything written from now on; older ones only decrypt. */
  ENCRYPTION_ACTIVE_KEY_VERSION: z.coerce.number().int().positive(),
});

/**
 * The master keys (KEKs). Held in a private field and rendered as version numbers only, so
 * logging or serialising a keyring cannot leak key material.
 */
export class Keyring {
  readonly #keys: ReadonlyMap<number, KeyObject>;
  readonly activeVersion: number;

  constructor(keys: ReadonlyMap<number, KeyObject>, activeVersion: number) {
    if (!keys.has(activeVersion)) {
      throw new ConfigError([
        `ENCRYPTION_ACTIVE_KEY_VERSION: no key with version ${activeVersion}`,
      ]);
    }
    this.#keys = new Map(keys);
    this.activeVersion = activeVersion;
  }

  get versions(): number[] {
    return [...this.#keys.keys()].sort((a, b) => a - b);
  }

  key(version: number): KeyObject {
    const key = this.#keys.get(version);
    if (!key) {
      throw new CryptoError('unknown_key_version', `No master key with version ${version}`);
    }
    return key;
  }

  toString(): string {
    return `[Keyring ${this.versions.map((v) => `v${v}`).join(',')} active=${this.activeVersion}]`;
  }

  toJSON(): string {
    return this.toString();
  }

  [inspect.custom](): string {
    return this.toString();
  }
}

/** Reads and validates the master keys. Call at startup so a bad key stops the boot. */
export function createKeyring(env: NodeJS.ProcessEnv = process.env): Keyring {
  const config = loadConfig(keyringEnvSchema, env);
  return new Keyring(parseKeys(config.ENCRYPTION_KEYS), config.ENCRYPTION_ACTIVE_KEY_VERSION);
}

/** Errors name the entry by position: a mistyped entry may be the key itself. */
function parseKeys(spec: string): Map<number, KeyObject> {
  const keys = new Map<number, KeyObject>();
  const seen = new Set<string>();
  const issues: string[] = [];

  spec.split(',').forEach((entry, i) => {
    const where = `ENCRYPTION_KEYS entry ${i + 1}`;
    const match = /^\s*([1-9]\d{0,5})\s*:\s*([A-Za-z0-9+/]+={0,2})\s*$/.exec(entry);
    if (!match) {
      issues.push(`${where}: expected "<version>:<base64 key>"`);
      return;
    }
    const version = Number(match[1]);
    const encoded = match[2]!;
    const bytes = Buffer.from(encoded, 'base64');
    if (bytes.length !== KEY_BYTES || bytes.toString('base64') !== encoded) {
      issues.push(`${where}: key must be ${KEY_BYTES} bytes of padded base64`);
    } else if (keys.has(version)) {
      issues.push(`${where}: version ${version} is listed twice`);
    } else if (seen.has(encoded)) {
      issues.push(`${where}: same key as an earlier version, so rotating to it changes nothing`);
    } else {
      seen.add(encoded);
      keys.set(version, createSecretKey(bytes));
    }
    bytes.fill(0);
  });

  if (issues.length) throw new ConfigError(issues);
  return keys;
}
