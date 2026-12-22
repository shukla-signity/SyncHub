import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { twoFactor } from 'better-auth/plugins';
import * as schema from '@synchub/db';
import type { Db } from '@synchub/db';
import { v7 } from 'uuid';
import type { ApiConfig } from '../config';
import { CLIENT_IP_HEADER } from './fastify-auth-route';
import type { Mailer } from './mailer';

/**
 * Better Auth handles passwords, sessions, email verification, password reset and TOTP 2FA.
 * Companies (tenants), memberships and roles are our own tables, so RLS stays in our hands.
 */
export function createAuth(deps: { db: Db; config: ApiConfig; mailer: Mailer }) {
  const { db, config, mailer } = deps;
  const production = config.NODE_ENV === 'production';

  return betterAuth({
    appName: 'SyncHub',
    baseURL: config.BETTER_AUTH_URL,
    secret: config.BETTER_AUTH_SECRET,
    trustedOrigins: [config.WEB_ORIGIN],
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: {
        user: schema.users,
        session: schema.sessions,
        account: schema.accounts,
        verification: schema.verifications,
        twoFactor: schema.twoFactors,
      },
    }),
    advanced: {
      database: { generateId: () => v7() },
      useSecureCookies: production,
      // The bridge sets this header from Fastify's req.ip (TRUST_PROXY applied). Never X-Forwarded-For.
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
    },
    // Per client IP and path. Memory storage is per instance; move to Redis before scaling out (ADR-020).
    rateLimit: {
      enabled: config.RATE_LIMITS === 'on',
      storage: 'memory',
      window: 60,
      max: 60,
      customRules: {
        '/sign-in/*': { window: 60, max: 5 },
        '/sign-up/*': { window: 60, max: 5 },
        '/two-factor/*': { window: 60, max: 5 },
        '/request-password-reset': { window: 900, max: 3 },
        '/reset-password': { window: 900, max: 5 },
        '/send-verification-email': { window: 900, max: 3 },
        // Reading the session is not a guessing target and the web app calls it often.
        '/get-session': { window: 60, max: 300 },
      },
    },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 12,
      requireEmailVerification: true,
      resetPasswordTokenExpiresIn: 60 * 60,
      sendResetPassword: async ({ user, url }) => {
        await mailer.send({
          to: user.email,
          subject: 'Reset your SyncHub password',
          text: `Use this link to choose a new password (valid for 1 hour):\n\n${url}\n\nIf you did not ask for this, ignore this email.`,
        });
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) => {
        await mailer.send({
          to: user.email,
          subject: 'Verify your email for SyncHub',
          text: `Welcome to SyncHub. Confirm your email with this link:\n\n${url}\n\nIf you did not sign up, ignore this email.`,
        });
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      additionalFields: {
        activeTenantId: { type: 'string', required: false, input: false },
      },
    },
    plugins: [twoFactor({ issuer: 'SyncHub' })],
  });
}

export type Auth = ReturnType<typeof createAuth>;
