import { baseEnvSchema, loadConfig, z } from '@synchub/config';

export const workersEnvSchema = baseEnvSchema.extend({
  SERVICE_NAME: z.string().default('workers'),
  REDIS_URL: z.string().url().default('redis://localhost:6379'),
  QUEUE_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(5),
  METRICS_HOST: z.string().default('0.0.0.0'),
  METRICS_PORT: z.coerce.number().int().min(1).max(65535).default(3100),
  /** How often the queue-depth gauge is refreshed. */
  QUEUE_POLL_INTERVAL_MS: z.coerce.number().int().min(1000).default(10_000),
});

export type WorkersConfig = z.infer<typeof workersEnvSchema>;

export function loadWorkersConfig(env: NodeJS.ProcessEnv = process.env): WorkersConfig {
  return loadConfig(workersEnvSchema, env);
}
