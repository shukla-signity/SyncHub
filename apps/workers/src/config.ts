import {
  baseEnvSchema,
  loadConfig,
  optionalVar,
  requireShopifyPair,
  shopifyVars,
  z,
} from '@synchub/config';

export const workersEnvSchema = baseEnvSchema
  .extend({
    SERVICE_NAME: z.string().default('workers'),
    REDIS_URL: z.string().url().default('redis://localhost:6379'),
    /** Connects as `worker_rw`, which may read stored tokens but is still bound by RLS. */
    DATABASE_URL: z.string().url(),
    /** Master keys for stored OAuth tokens; the format is checked by the keyring at boot (ADR-025). */
    ENCRYPTION_KEYS: z.string().min(1),
    ENCRYPTION_ACTIVE_KEY_VERSION: z.coerce.number().int().positive(),
    ...shopifyVars,
    /**
     * Public https address of the ingestion service. Empty until it exists (slice 6): registering
     * webhooks earlier would point providers at an address that cannot accept them.
     */
    INGESTION_PUBLIC_URL: optionalVar.pipe(z.url({ protocol: /^https$/ }).optional()),
    QUEUE_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(5),
    METRICS_HOST: z.string().default('0.0.0.0'),
    METRICS_PORT: z.coerce.number().int().min(1).max(65535).default(3100),
    /** How often the queue-depth gauge is refreshed. */
    QUEUE_POLL_INTERVAL_MS: z.coerce.number().int().min(1000).default(10_000),
  })
  .superRefine(requireShopifyPair);

export type WorkersConfig = z.infer<typeof workersEnvSchema>;

export function loadWorkersConfig(env: NodeJS.ProcessEnv = process.env): WorkersConfig {
  return loadConfig(workersEnvSchema, env);
}
