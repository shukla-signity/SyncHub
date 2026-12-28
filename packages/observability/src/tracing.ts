import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from '@opentelemetry/semantic-conventions';

export interface TracingOptions {
  service: string;
  version: string;
  /** OTLP HTTP endpoint, e.g. http://alloy:4318. Tracing is disabled when omitted. */
  otlpEndpoint?: string;
}

/**
 * Query parameters replaced with REDACTED in span URLs. Setting the option replaces the library's
 * defaults, so its signature parameters are repeated here.
 */
export const REDACTED_QUERY_PARAMS = [
  'code',
  'state',
  'hmac',
  'token',
  'access_token',
  'refresh_token',
  'client_secret',
  'sig',
  'Signature',
  'AWSAccessKeyId',
  'X-Amz-Signature',
  'X-Amz-Credential',
  'X-Amz-Security-Token',
  'X-Goog-Signature',
];

/**
 * Starts OpenTelemetry. Call before importing the HTTP framework so
 * auto-instrumentation can patch it. Returns a shutdown function (or a no-op).
 */
export function startTracing(opts: TracingOptions): () => Promise<void> {
  if (!opts.otlpEndpoint) return async () => {};

  const sdk = new NodeSDK({
    resource: resourceFromAttributes({
      [ATTR_SERVICE_NAME]: opts.service,
      [ATTR_SERVICE_VERSION]: opts.version,
    }),
    traceExporter: new OTLPTraceExporter({ url: `${opts.otlpEndpoint}/v1/traces` }),
    instrumentations: [
      getNodeAutoInstrumentations({
        '@opentelemetry/instrumentation-fs': { enabled: false },
        '@opentelemetry/instrumentation-http': {
          redactedQueryParams: REDACTED_QUERY_PARAMS,
          redactedQueryParamsServer: REDACTED_QUERY_PARAMS,
        },
      }),
    ],
  });
  sdk.start();
  return () => sdk.shutdown();
}
