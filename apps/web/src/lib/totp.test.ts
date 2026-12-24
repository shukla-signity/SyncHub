import { describe, expect, it } from 'vitest';
import { groupSecret, parseTotpUri } from './totp';

describe('parseTotpUri', () => {
  it('reads secret, account and issuer', () => {
    expect(
      parseTotpUri(
        'otpauth://totp/SyncHub:ada%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=SyncHub',
      ),
    ).toEqual({ secret: 'JBSWY3DPEHPK3PXP', account: 'ada@example.com', issuer: 'SyncHub' });
  });

  it('returns null for anything that is not a TOTP URI with a secret', () => {
    expect(parseTotpUri('https://example.com/?secret=x')).toBeNull();
    expect(parseTotpUri('otpauth://totp/x')).toBeNull();
    expect(parseTotpUri('not a url')).toBeNull();
  });
});

describe('groupSecret', () => {
  it('groups by four', () => {
    expect(groupSecret('JBSWY3DPEHPK3PXP')).toBe('JBSW Y3DP EHPK 3PXP');
    expect(groupSecret('ABCDEF')).toBe('ABCD EF');
  });
});
