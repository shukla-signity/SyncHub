import { describe, expect, it } from 'vitest';
import { resetPasswordSchema, signUpSchema, totpSchema } from './schemas';

describe('form schemas', () => {
  const valid = {
    name: 'Ada',
    email: ' Ada@Example.COM ',
    password: 'correct horse battery',
    confirm: 'correct horse battery',
  };

  it('normalises the email and accepts a long passphrase', () => {
    expect(signUpSchema.parse(valid).email).toBe('ada@example.com');
  });

  it('rejects short or mismatched passwords on the right field', () => {
    const short = signUpSchema.safeParse({ ...valid, password: 'short', confirm: 'short' });
    expect(short.success).toBe(false);
    expect(short.error?.issues[0]?.path).toEqual(['password']);

    const mismatch = resetPasswordSchema.safeParse({
      password: 'a'.repeat(12),
      confirm: 'b'.repeat(12),
    });
    expect(mismatch.error?.issues[0]?.path).toEqual(['confirm']);
  });

  it('accepts only 6-digit TOTP codes', () => {
    expect(totpSchema.safeParse({ code: ' 123456 ', trustDevice: false }).success).toBe(true);
    expect(totpSchema.safeParse({ code: '12345', trustDevice: false }).success).toBe(false);
    expect(totpSchema.safeParse({ code: '12345a', trustDevice: false }).success).toBe(false);
  });
});
