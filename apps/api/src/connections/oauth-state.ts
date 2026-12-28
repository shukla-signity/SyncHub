import { createHash, randomBytes } from 'node:crypto';

export const STATE_TTL_MS = 10 * 60_000;
/** Connects one user may have in progress at once in a company. */
export const MAX_LIVE_STATES = 10;

const sha256 = (value: string) => createHash('sha256').update(value).digest();

/** 256 random bits, so it cannot be guessed and a plain hash is enough to store it. */
export function newState(): { state: string; stateHash: string } {
  const state = randomBytes(32).toString('base64url');
  return { state, stateHash: hashState(state) };
}

export const hashState = (state: string): string => sha256(state).toString('hex');

/** PKCE (RFC 7636, S256): the challenge goes through the browser, the verifier never does. */
export function newPkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: sha256(verifier).toString('base64url') };
}

/** Ties an encrypted verifier to its row (ADR-025). */
export const pkceAad = (stateHash: string) => `oauth_state:${stateHash}|pkce_verifier`;

/** Ties an encrypted token to its row and column. Workers need the same string to decrypt. */
export const tokenAad = (
  tenantId: string,
  connectionId: string,
  column: 'access_token' | 'refresh_token',
) => `tenant:${tenantId}|connection:${connectionId}|${column}`;
