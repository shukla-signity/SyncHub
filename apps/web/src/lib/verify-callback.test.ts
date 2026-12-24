import { describe, expect, it } from 'vitest';
import { nextParam, withNext } from './search-params';
import { verifyCallbackUrl } from './verify-callback';

describe('verifyCallbackUrl', () => {
  it('keeps next so an invite can resume after verification', () => {
    expect(verifyCallbackUrl('/invite/accept?token=abc')).toBe(
      '/verify-email?status=done&next=%2Finvite%2Faccept%3Ftoken%3Dabc',
    );
    expect(verifyCallbackUrl('/')).toBe('/verify-email?status=done');
  });

  it('round-trips through nextParam', () => {
    const url = new URL(verifyCallbackUrl('/invite/accept?token=abc'), 'http://x');
    expect(nextParam(Object.fromEntries(url.searchParams))).toBe('/invite/accept?token=abc');
  });
});

describe('withNext', () => {
  it('omits the default destination', () => {
    expect(withNext('/login', '/')).toBe('/login');
    expect(withNext('/login', '/team')).toBe('/login?next=%2Fteam');
  });

  it('nextParam rejects an off-site destination', () => {
    expect(nextParam({ next: 'https://evil.example' })).toBe('/');
  });
});
