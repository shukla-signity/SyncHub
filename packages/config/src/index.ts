import { readFileSync } from 'node:fs';
import { z } from 'zod';

/** Variables every SyncHub service needs. Services extend this with their own. */
export const baseEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
  SERVICE_NAME: z.string().min(1),
  SERVICE_VERSION: z.string().default('0.0.0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  OTEL_EXPORTER_OTLP_ENDPOINT: z.string().url().optional(),
});

export type BaseEnv = z.infer<typeof baseEnvSchema>;

export class ConfigError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid configuration:\n  - ${issues.join('\n  - ')}`);
    this.name = 'ConfigError';
  }
}

/**
 * Resolves Docker-secrets style variables: if `FOO_FILE` is set and `FOO` is not,
 * `FOO` is read from that file (trailing newline trimmed).
 */
export function resolveFileVars(env: NodeJS.ProcessEnv): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = { ...env };
  for (const [key, path] of Object.entries(env)) {
    if (!key.endsWith('_FILE') || !path) continue;
    const target = key.slice(0, -'_FILE'.length);
    if (out[target] === undefined) {
      out[target] = readFileSync(path, 'utf8').replace(/\r?\n$/, '');
    }
  }
  return out;
}

/**
 * Validates the environment against `schema` and fails fast with every problem listed.
 * Never includes values in the error, so secrets cannot leak into logs.
 */
export function loadConfig<S extends z.ZodTypeAny>(
  schema: S,
  env: NodeJS.ProcessEnv = process.env,
): z.infer<S> {
  const result = schema.safeParse(resolveFileVars(env));
  if (!result.success) {
    throw new ConfigError(
      result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
    );
  }
  return result.data;
}

/** An optional variable. Compose passes unset variables as empty strings, so those count as unset. */
export const optionalVar = z
  .string()
  .optional()
  .transform((v) => v || undefined);

/** The Shopify app's credentials, for every service that calls Shopify. Both or neither. */
export const shopifyVars = {
  SHOPIFY_CLIENT_ID: optionalVar,
  SHOPIFY_CLIENT_SECRET: optionalVar,
};

export function requireShopifyPair(
  v: { SHOPIFY_CLIENT_ID?: string; SHOPIFY_CLIENT_SECRET?: string },
  ctx: z.RefinementCtx,
): void {
  if (!v.SHOPIFY_CLIENT_ID === !v.SHOPIFY_CLIENT_SECRET) return;
  const missing = v.SHOPIFY_CLIENT_ID ? 'SHOPIFY_CLIENT_SECRET' : 'SHOPIFY_CLIENT_ID';
  ctx.addIssue({
    code: 'custom',
    path: [missing],
    message: 'set both Shopify values or neither',
  });
}

export { z };
