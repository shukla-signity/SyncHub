import { baseEnvSchema, loadConfig, z } from '@synchub/config';

export const apiEnvSchema = baseEnvSchema.extend({
  SERVICE_NAME: z.string().default('api'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  /** Connects as the `app_rw` role (never a superuser: it would bypass RLS). */
  DATABASE_URL: z.string().url(),
  /** Signs sessions and encrypts 2FA secrets. At least 32 characters. */
  BETTER_AUTH_SECRET: z.string().min(32),
  /** Public URL of this api, used in links sent by Better Auth. */
  BETTER_AUTH_URL: z.string().url().default('http://localhost:3000'),
  /** The web app origin: allowed for CORS/CSRF and used in email links. */
  WEB_ORIGIN: z.string().url().default('http://localhost:3002'),
  SMTP_URL: z.string().url().default('smtp://localhost:1025'),
  MAIL_FROM: z.string().default('SyncHub <no-reply@synchub.local>'),
  INVITE_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(72),
});

export type ApiConfig = z.infer<typeof apiEnvSchema>;

export const API_CONFIG = Symbol('API_CONFIG');

export function loadApiConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  return loadConfig(apiEnvSchema, env);
}
