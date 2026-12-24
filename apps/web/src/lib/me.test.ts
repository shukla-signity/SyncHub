import { describe, expect, it } from 'vitest';
import {
  decideRoute,
  meSchema,
  MFA_SETUP_PATH,
  ONBOARDING_PATH,
  SELECT_COMPANY_PATH,
  type Me,
} from './me';

const company = (id: string, status = 'active', role = 'owner') => ({
  id,
  name: `Co ${id}`,
  slug: `co-${id}`,
  role,
  status,
});

function me(overrides: Partial<Me> = {}): Me {
  return {
    user: { id: 'u1', email: 'a@b.c', emailVerified: true, twoFactorEnabled: true },
    companies: [company('t1')],
    activeCompanyId: 't1',
    role: 'owner',
    permissions: ['members:read'],
    mfaSetupRequired: false,
    ...overrides,
  };
}

describe('decideRoute', () => {
  it('lets a ready user stay anywhere, including the setup pages', () => {
    for (const path of ['/', '/team', SELECT_COMPANY_PATH, ONBOARDING_PATH, MFA_SETUP_PATH]) {
      expect(decideRoute(me(), path)).toBeNull();
    }
  });

  it('sends a user with no usable company to onboarding', () => {
    const none = me({ companies: [], activeCompanyId: null, role: null, permissions: [] });
    expect(decideRoute(none, '/')).toBe(ONBOARDING_PATH);
    expect(decideRoute(none, SELECT_COMPANY_PATH)).toBe(ONBOARDING_PATH);
    expect(decideRoute(none, MFA_SETUP_PATH)).toBe(ONBOARDING_PATH);
    expect(decideRoute(none, ONBOARDING_PATH)).toBeNull();

    const suspended = me({ companies: [company('t1', 'suspended')], activeCompanyId: null });
    expect(decideRoute(suspended, '/team')).toBe(ONBOARDING_PATH);
  });

  it('asks to choose when there are several companies and none is active', () => {
    const several = me({ companies: [company('t1'), company('t2')], activeCompanyId: null });
    expect(decideRoute(several, '/team')).toBe(SELECT_COMPANY_PATH);
    expect(decideRoute(several, MFA_SETUP_PATH)).toBe(SELECT_COMPANY_PATH);
    expect(decideRoute(several, SELECT_COMPANY_PATH)).toBeNull();
    expect(decideRoute(several, ONBOARDING_PATH)).toBeNull();
  });

  it('holds owners and admins without 2FA on the setup pages', () => {
    const noMfa = me({ mfaSetupRequired: true });
    expect(decideRoute(noMfa, '/')).toBe(MFA_SETUP_PATH);
    expect(decideRoute(noMfa, '/settings/api-keys')).toBe(MFA_SETUP_PATH);
    expect(decideRoute(noMfa, MFA_SETUP_PATH)).toBeNull();
    expect(decideRoute(noMfa, SELECT_COMPANY_PATH)).toBeNull();
  });

  it('does not treat look-alike paths as setup pages', () => {
    expect(decideRoute(me({ mfaSetupRequired: true }), '/select-company-x')).toBe(MFA_SETUP_PATH);
  });
});

describe('meSchema', () => {
  it('rejects a response that is missing fields', () => {
    expect(meSchema.safeParse({ user: { id: 'u1' } }).success).toBe(false);
    expect(meSchema.safeParse(me()).success).toBe(true);
  });
});
