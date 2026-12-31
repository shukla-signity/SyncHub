/** Loaded first by main.ts so OpenTelemetry can patch modules before they are required. */
import { startTracing } from '@synchub/observability';
import { loadIngestionConfig } from './config';

export const config = loadIngestionConfig();

export const stopTracing = startTracing({
  service: config.SERVICE_NAME,
  version: config.SERVICE_VERSION,
  otlpEndpoint: config.OTEL_EXPORTER_OTLP_ENDPOINT,
});
