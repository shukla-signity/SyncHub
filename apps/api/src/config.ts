import { baseEnvSchema, loadConfig, z } from '@synchub/config';

/** Compose passes unset variables as empty strings. */
const optionalSecret = z
  .string()
  .optional()
  .transform((v) => v || undefined);

const apiVars = baseEnvSchema.extend({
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
  /** Master keys for stored OAuth tokens; the format is checked by the keyring at boot (ADR-025). */
  ENCRYPTION_KEYS: z.string().min(1),
  ENCRYPTION_ACTIVE_KEY_VERSION: z.coerce.number().int().positive(),
  /** How long a provider may take to swap an OAuth code for tokens. */
  OAUTH_EXCHANGE_TIMEOUT_MS: z.coerce.number().int().min(100).max(60_000).default(10_000),
  SMTP_URL: z.string().url().default('smtp://localhost:1025'),
  MAIL_FROM: z.string().default('SyncHub <no-reply@synchub.local>'),
  /** The Shopify app's credentials. Without them Shopify cannot be connected. */
  SHOPIFY_CLIENT_ID: optionalSecret,
  SHOPIFY_CLIENT_SECRET: optionalSecret,
  INVITE_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(72),
  /**
   * Proxies whose X-Forwarded-For is believed (proxy-addr syntax: names or CIDRs, comma-separated).
   * Default: loopback + private ranges, i.e. the web container on the Docker network. Anything
   * else is treated as the client itself, so a caller cannot fake its IP to dodge rate limits.
   */
  TRUST_PROXY: z
    .string()
    .default('loopback,uniquelocal')
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  /** Rate limits on /api/auth/* and /v1/*. Only tests turn this off. */
  RATE_LIMITS: z.enum(['on', 'off']).default('on'),
  /** Requests per minute per client IP on /v1/* (auth routes have their own, stricter limits). */
  API_RATE_LIMIT_PER_MIN: z.coerce.number().int().min(10).max(100_000).default(300),
});

export const apiEnvSchema = apiVars.superRefine((v, ctx) => {
  if (!v.SHOPIFY_CLIENT_ID !== !v.SHOPIFY_CLIENT_SECRET) {
    const missing = v.SHOPIFY_CLIENT_ID ? 'SHOPIFY_CLIENT_SECRET' : 'SHOPIFY_CLIENT_ID';
    ctx.addIssue({
      code: 'custom',
      path: [missing],
      message: 'set both Shopify values or neither',
    });
  }
});

export type ApiConfig = z.infer<typeof apiEnvSchema>;

export const API_CONFIG = Symbol('API_CONFIG');

export function loadApiConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  return loadConfig(apiEnvSchema, env);
}
