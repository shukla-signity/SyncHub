import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** Only these scopes may be given to an API key. Members, keys and tenant admin stay human-only. */
export const API_KEY_SCOPES = [
  'data:read',
  'data:write',
  'connections:read',
  'connections:write',
] as const;

const KEY_RE = /^sh_([a-f0-9]{12})_([A-Za-z0-9_-]{32,})$/;

export interface GeneratedKey {
  /** Shown to the user once. */
  key: string;
  prefix: string;
  /** Stored. */
  hash: string;
}

/**
 * Key format: sh_<12 hex prefix>_<secret>. The secret is 192 bits of randomness, so a fast SHA-256 hash is
 * safe here (slow password hashes protect low-entropy secrets) and keeps API-key auth cheap per request.
 */
export function generateApiKey(): GeneratedKey {
  const prefix = randomBytes(6).toString('hex');
  const secret = randomBytes(24).toString('base64url');
  return { key: `sh_${prefix}_${secret}`, prefix, hash: hashSecret(secret) };
}

export function hashSecret(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}

export function parseApiKey(raw: string): { prefix: string; secret: string } | null {
  const m = KEY_RE.exec(raw);
  return m ? { prefix: m[1]!, secret: m[2]! } : null;
}

export function secretMatches(secret: string, storedHash: string): boolean {
  const a = Buffer.from(hashSecret(secret), 'hex');
  const b = Buffer.from(storedHash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}
