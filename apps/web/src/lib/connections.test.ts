import { describe, expect, it } from 'vitest';
import { ApiError } from './api';
import { callbackMessage, connectSchema, startErrorMessage } from './connections';

/** Every code in apps/api/src/connections/oauth-error.ts. */
const CODES = [
  'invalid_state',
  'expired_state',
  'invalid_callback',
  'access_denied',
  'provider_unavailable',
  'exchange_failed',
  'missing_scopes',
  'account_in_use',
  'save_failed',
  'session_expired',
  'forbidden',
  'mfa_required',
  'user_required',
  'internal_error',
];

describe('callbackMessage', () => {
  it('has its own sentence for every api code', () => {
    const fallback = callbackMessage('something_new');
    for (const code of CODES.filter((c) => c !== 'internal_error')) {
      expect(callbackMessage(code), code).not.toBe(fallback);
    }
    expect(callbackMessage('internal_error')).toBe(fallback);
  });

  it('never repeats what was in the address, including object member names', () => {
    const fallback = callbackMessage('something_new');
    expect(callbackMessage('<script>alert(1)</script>')).toBe(fallback);
    expect(callbackMessage('toString')).toBe(fallback);
    expect(callbackMessage('__proto__')).toBe(fallback);
  });
});

describe('startErrorMessage', () => {
  it('explains the errors a start can return and falls back to the general message', () => {
    expect(startErrorMessage(new ApiError(400, 'invalid_account'))).toMatch(/shop address/);
    expect(startErrorMessage(new ApiError(404, 'provider_not_available'))).toMatch(/available/);
    expect(startErrorMessage(new ApiError(429, 'too_many_attempts'))).toMatch(/10 minutes/);
    expect(startErrorMessage(new ApiError(403, 'forbidden'))).toMatch(/permission/);
  });
});

describe('connectSchema', () => {
  it('needs an address of at most 255 characters and leaves the format to the api', () => {
    expect(connectSchema.safeParse({ accountRef: '  ' }).success).toBe(false);
    expect(connectSchema.safeParse({ accountRef: 'a'.repeat(256) }).success).toBe(false);
    expect(connectSchema.parse({ accountRef: ' my-shop ' })).toEqual({ accountRef: 'my-shop' });
  });
});
