import { baseEnvSchema, loadConfig, z } from '@synchub/config';

export const apiEnvSchema = baseEnvSchema.extend({
  SERVICE_NAME: z.string().default('api'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
});

export type ApiConfig = z.infer<typeof apiEnvSchema>;

export const API_CONFIG = Symbol('API_CONFIG');

export function loadApiConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  return loadConfig(apiEnvSchema, env);
}
