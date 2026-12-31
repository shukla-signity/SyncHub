import { baseEnvSchema, loadConfig, requireShopifyPair, shopifyVars, z } from '@synchub/config';

export const ingestionEnvSchema = baseEnvSchema
  .extend({
    SERVICE_NAME: z.string().default('ingestion'),
    HOST: z.string().default('0.0.0.0'),
    /** Public: providers reach it through the tunnel. */
    PORT: z.coerce.number().int().min(1).max(65535).default(3200),
    /** Internal: metrics and health. Never published through the tunnel. */
    METRICS_HOST: z.string().default('0.0.0.0'),
    METRICS_PORT: z.coerce.number().int().min(1).max(65535).default(3201),
    /** Connects as `ingestion_rw`, which can add events and look up an account, nothing else. */
    DATABASE_URL: z.string().url(),
    DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
    ...shopifyVars,
    S3_ENDPOINT: z.string().url(),
    S3_REGION: z.string().min(1).default('us-east-1'),
    S3_BUCKET: z.string().min(1).default('synchub-raw'),
    S3_ACCESS_KEY_ID: z.string().min(1),
    S3_SECRET_ACCESS_KEY: z.string().min(1),
    WEBHOOK_MAX_BYTES: z.coerce.number().int().min(1024).default(10_485_760),
    /** Bodies are read before the signature can be checked, so this bounds the memory they use. */
    WEBHOOK_MAX_IN_FLIGHT: z.coerce.number().int().min(1).max(1000).default(50),
  })
  .superRefine(requireShopifyPair);

export type IngestionConfig = z.infer<typeof ingestionEnvSchema>;

export function loadIngestionConfig(env: NodeJS.ProcessEnv = process.env): IngestionConfig {
  return loadConfig(ingestionEnvSchema, env);
}
