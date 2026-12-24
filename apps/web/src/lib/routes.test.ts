import { describe, expect, it } from 'vitest';
import { isPublicPath, safeNext } from './routes';

describe('isPublicPath', () => {
  it('allows the auth pages and their sub-paths', () => {
    expect(isPublicPath('/login')).toBe(true);
    expect(isPublicPath('/login/2fa')).toBe(true);
    expect(isPublicPath('/invite/accept')).toBe(true);
  });

  it('does not treat look-alike prefixes as public', () => {
    expect(isPublicPath('/loginx')).toBe(false);
    expect(isPublicPath('/team')).toBe(false);
    expect(isPublicPath('/')).toBe(false);
  });
});

describe('safeNext', () => {
  it('keeps same-origin relative paths, with query and hash', () => {
    expect(safeNext('/team?tab=invites#top')).toBe('/team?tab=invites#top');
  });

  it.each([
    'https://evil.example/x',
    '//evil.example',
    '/\\evil.example',
    'javascript:alert(1)',
    'team',
    '',
    null,
    undefined,
  ])('falls back for %s', (value) => {
    expect(safeNext(value, '/home')).toBe('/home');
  });
});
