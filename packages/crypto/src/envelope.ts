import { createCipheriv, createDecipheriv, randomBytes, type CipherKey } from 'node:crypto';
import { CryptoError } from './errors';
import { KEY_BYTES, type Keyring } from './keyring';

/**
 * Envelope encryption. Every secret gets its own random data key (DEK); the DEK is stored next
 * to the ciphertext, encrypted ("wrapped") under a versioned master key.
 *
 *   v1.<keyVersion>.<wrappedDek>.<dekIv>.<dekTag>.<iv>.<tag>.<ciphertext>   (base64url)
 *
 * The data layer is bound to the caller's AAD (which row the secret belongs to). The key layer
 * is bound to the key version only, so rewrap() works without knowing the AAD.
 */
const FORMAT = 'v1';
const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;

export const MAX_PLAINTEXT_BYTES = 64 * 1024;

interface Sealed {
  iv: Buffer;
  tag: Buffer;
  data: Buffer;
}

interface Envelope {
  keyVersion: number;
  dek: Sealed;
  body: Sealed;
}

/**
 * @param aad what the secret belongs to, e.g. `tenant:<id>|connection:<id>|access_token`.
 *            The same value must be given to decrypt, so a ciphertext copied into another
 *            tenant's row is useless there.
 */
export function encrypt(keyring: Keyring, plaintext: string, aad: string): string {
  const input = Buffer.from(plaintext, 'utf8');
  if (input.length > MAX_PLAINTEXT_BYTES) {
    throw new CryptoError('too_large', `Plaintext is over ${MAX_PLAINTEXT_BYTES} bytes`);
  }
  const dek = randomBytes(KEY_BYTES);
  try {
    const body = seal(dek, input, dataAad(aad));
    return serialise({ keyVersion: keyring.activeVersion, dek: wrap(keyring, dek), body });
  } finally {
    dek.fill(0);
    input.fill(0);
  }
}

export function decrypt(keyring: Keyring, envelope: string, aad: string): string {
  const parsed = parse(envelope);
  const boundTo = dataAad(aad);
  const dek = unwrap(keyring, parsed);
  try {
    const output = open(dek, parsed.body, boundTo);
    const text = output.toString('utf8');
    output.fill(0);
    return text;
  } finally {
    dek.fill(0);
  }
}

/**
 * Moves an envelope to the active master key by re-wrapping only its DEK. The secret itself is
 * not decrypted. Returns the input unchanged if it is already on the active key.
 */
export function rewrap(keyring: Keyring, envelope: string): string {
  const parsed = parse(envelope);
  if (parsed.keyVersion === keyring.activeVersion) return envelope;
  const dek = unwrap(keyring, parsed);
  try {
    return serialise({
      keyVersion: keyring.activeVersion,
      dek: wrap(keyring, dek),
      body: parsed.body,
    });
  } finally {
    dek.fill(0);
  }
}

/** Which master key an envelope needs; lets a rotation job find rows still to re-wrap. */
export function keyVersionOf(envelope: string): number {
  return parse(envelope).keyVersion;
}

function dataAad(aad: string): Buffer {
  if (!aad) throw new CryptoError('invalid_input', 'AAD is required');
  return Buffer.from(`${FORMAT}|data|${aad}`, 'utf8');
}

function keyAad(version: number): Buffer {
  return Buffer.from(`${FORMAT}|dek|${version}`, 'utf8');
}

function wrap(keyring: Keyring, dek: Buffer): Sealed {
  const version = keyring.activeVersion;
  return seal(keyring.key(version), dek, keyAad(version));
}

function unwrap(keyring: Keyring, envelope: Envelope): Buffer {
  return open(keyring.key(envelope.keyVersion), envelope.dek, keyAad(envelope.keyVersion));
}

function seal(key: CipherKey, plaintext: Buffer, aad: Buffer): Sealed {
  // A fresh random IV on every call: GCM breaks if a key ever sees the same IV twice.
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(aad);
  const data = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return { iv, data, tag: cipher.getAuthTag() };
}

function open(key: CipherKey, sealed: Sealed, aad: Buffer): Buffer {
  const decipher = createDecipheriv(ALGORITHM, key, sealed.iv, { authTagLength: TAG_BYTES });
  decipher.setAAD(aad);
  decipher.setAuthTag(sealed.tag);
  const head = decipher.update(sealed.data);
  try {
    return Buffer.concat([head, decipher.final()]);
  } catch {
    throw new CryptoError('auth_failed', 'Ciphertext could not be authenticated');
  } finally {
    // Unverified plaintext must never outlive the check.
    head.fill(0);
  }
}

function serialise({ keyVersion, dek, body }: Envelope): string {
  const parts = [dek.data, dek.iv, dek.tag, body.iv, body.tag, body.data];
  return [FORMAT, String(keyVersion), ...parts.map((p) => p.toString('base64url'))].join('.');
}

function parse(envelope: string): Envelope {
  const parts = envelope.split('.');
  const [format, version, ...encoded] = parts;
  if (parts.length !== 8 || format !== FORMAT || !/^[1-9]\d{0,5}$/.test(version!)) {
    throw malformed();
  }
  return {
    keyVersion: Number(version),
    dek: {
      data: decode(encoded[0]!, KEY_BYTES),
      iv: decode(encoded[1]!, IV_BYTES),
      tag: decode(encoded[2]!, TAG_BYTES),
    },
    body: {
      iv: decode(encoded[3]!, IV_BYTES),
      tag: decode(encoded[4]!, TAG_BYTES),
      data: decode(encoded[5]!),
    },
  };
}

/** Strict: Buffer.from() silently skips bad characters, so re-encode and compare. */
function decode(part: string, length?: number): Buffer {
  const bytes = Buffer.from(part, 'base64url');
  if (bytes.toString('base64url') !== part) throw malformed();
  if (length !== undefined && bytes.length !== length) throw malformed();
  return bytes;
}

function malformed(): CryptoError {
  return new CryptoError('malformed', 'Not a v1 encryption envelope');
}
