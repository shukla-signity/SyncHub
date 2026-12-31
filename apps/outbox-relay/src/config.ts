import { baseEnvSchema, loadConfig, z } from '@synchub/config';

export const relayEnvSchema = baseEnvSchema.extend({
  SERVICE_NAME: z.string().default('outbox-relay'),
  /** Connects as `relay_rw`: it reads the outbox and marks rows published, nothing else. */
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url().default('redis://localhost:6379'),
  /** Wait between looks at an empty outbox. */
  OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().min(50).max(60_000).default(1000),
  OUTBOX_BATCH_SIZE: z.coerce.number().int().min(1).max(1000).default(100),
  METRICS_HOST: z.string().default('0.0.0.0'),
  METRICS_PORT: z.coerce.number().int().min(1).max(65535).default(3101),
});

export type RelayConfig = z.infer<typeof relayEnvSchema>;

export function loadRelayConfig(env: NodeJS.ProcessEnv = process.env): RelayConfig {
  return loadConfig(relayEnvSchema, env);
}
