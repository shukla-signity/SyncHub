/**
 * Loaded first by main.ts (CommonJS evaluates imports in order), so OpenTelemetry
 * patches http/fastify before they are required.
 */
import { startTracing } from '@synchub/observability';
import { loadApiConfig } from './config';

export const config = loadApiConfig();

export const stopTracing = startTracing({
  service: config.SERVICE_NAME,
  version: config.SERVICE_VERSION,
  otlpEndpoint: config.OTEL_EXPORTER_OTLP_ENDPOINT,
});
