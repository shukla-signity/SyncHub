import { z } from 'zod';

/** GET /v1/me, validated like any other external input. */
export const meSchema = z.object({
  user: z.object({
    id: z.string(),
    email: z.string(),
    emailVerified: z.boolean(),
    twoFactorEnabled: z.boolean().nullable().optional(),
  }),
  companies: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      slug: z.string(),
      role: z.string(),
      status: z.string(),
    }),
  ),
  activeCompanyId: z.string().nullable(),
  role: z.string().nullable(),
  permissions: z.array(z.string()),
  mfaSetupRequired: z.boolean(),
});

export type Me = z.infer<typeof meSchema>;

export const ME_QUERY_KEY = ['me'] as const;

export const ONBOARDING_PATH = '/onboarding/company';
export const SELECT_COMPANY_PATH = '/select-company';
export const MFA_SETUP_PATH = '/settings/security/2fa';

/** Pages a user may open while they still have to finish a setup step. */
const SETUP_PATHS = [ONBOARDING_PATH, SELECT_COMPANY_PATH, MFA_SETUP_PATH];

function isOn(pathname: string, path: string): boolean {
  return pathname === path || pathname.startsWith(`${path}/`);
}

/**
 * Where a signed-in user must go before they can use the page they asked for, or null to stay.
 * This only steers the browser; the api enforces the same rules (no_active_tenant, mfa_required).
 */
export function decideRoute(me: Me, pathname: string): string | null {
  const active = me.companies.filter((c) => c.status === 'active');

  if (active.length === 0) {
    // Nothing to use yet: the only choice is to create a company (or accept an invite by link).
    return isOn(pathname, ONBOARDING_PATH) ? null : ONBOARDING_PATH;
  }

  if (!me.activeCompanyId) {
    // Several companies and none chosen (one company is chosen automatically by the api).
    return isOn(pathname, SELECT_COMPANY_PATH) || isOn(pathname, ONBOARDING_PATH)
      ? null
      : SELECT_COMPANY_PATH;
  }

  if (me.mfaSetupRequired) {
    // Owners and admins must enable 2FA first; they may still switch to another company.
    return SETUP_PATHS.some((p) => isOn(pathname, p)) ? null : MFA_SETUP_PATH;
  }

  return null;
}

export function hasPermission(me: Me | undefined, permission: string): boolean {
  return Boolean(me?.permissions.includes(permission));
}
