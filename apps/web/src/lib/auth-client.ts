'use client';

import { twoFactorClient } from 'better-auth/client/plugins';
import { createAuthClient } from 'better-auth/react';

/**
 * Talks to Better Auth through the same-origin proxy (/api/auth/* is rewritten to the api), so the
 * session cookie is first-party. 2FA redirects are handled by the login form, not a page reload.
 */
export const authClient = createAuthClient({
  baseURL: typeof window === 'undefined' ? undefined : window.location.origin,
  plugins: [twoFactorClient()],
});
