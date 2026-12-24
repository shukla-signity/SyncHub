import { describe, expect, it } from 'vitest';
import { authErrorMessage } from './auth-errors';

describe('authErrorMessage', () => {
  it('maps known Better Auth codes', () => {
    expect(authErrorMessage({ code: 'INVALID_EMAIL_OR_PASSWORD', status: 401 })).toBe(
      'Wrong email or password.',
    );
    expect(authErrorMessage({ code: 'INVALID_CODE' })).toMatch(/code is not right/);
  });

  it('puts rate limiting ahead of the code', () => {
    expect(authErrorMessage({ code: 'INVALID_CODE', status: 429 })).toMatch(/Too many attempts/);
  });

  it('never shows the raw server message for unknown errors', () => {
    expect(
      authErrorMessage({ code: 'SOMETHING_INTERNAL', message: 'db exploded', status: 400 }),
    ).toBe('That did not work. Please check the details and try again.');
    expect(authErrorMessage({ status: 503, message: 'upstream' })).toMatch(/on our side/);
    expect(authErrorMessage(null)).toBe('');
  });
});
