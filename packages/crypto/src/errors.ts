/**
 * - auth_failed: tampered data, wrong key bytes, or a different AAD than at encryption.
 * - unknown_key_version: the envelope needs a master key that is not in the keyring.
 * - malformed: not an envelope this code understands.
 * - too_large / invalid_input: the caller passed something we refuse to encrypt.
 */
export type CryptoErrorCode =
  'auth_failed' | 'unknown_key_version' | 'malformed' | 'too_large' | 'invalid_input';

/** Messages are fixed text plus, at most, a key version: never data, keys or plaintext. */
export class CryptoError extends Error {
  override readonly name = 'CryptoError';
  constructor(
    readonly code: CryptoErrorCode,
    message: string,
  ) {
    super(message);
  }
}
