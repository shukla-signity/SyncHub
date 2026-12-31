import type { Connector, RawEvent } from '@synchub/connector-sdk';
import Fastify, { type FastifyError, type FastifyInstance, type FastifyRequest } from 'fastify';
import { ingestEvent, type IngestDeps, type IngestResult } from './ingest';
import type { IngestionMetrics } from './metrics';

/** Shopify gives up after 5 s. Answering 503 first keeps the outcome ours. */
export const DEADLINE_MS = 3000;
/** Longest a request may take to arrive, so a slow sender cannot hold a slot. */
const UPLOAD_TIMEOUT_MS = 10_000;

type Outcome =
  IngestResult | 'invalid_signature' | 'invalid' | 'too_large' | 'overloaded' | 'unavailable';

declare module 'fastify' {
  interface FastifyRequest {
    outcome: Outcome | null;
  }
}

export interface ServerDeps extends IngestDeps {
  /** Connectors by provider code. */
  connectors: ReadonlyMap<string, Connector>;
  metrics: Pick<IngestionMetrics, 'received' | 'duration'>;
  maxBytes: number;
  maxInFlight: number;
  deadlineMs?: number;
}

/** The public server: webhooks and /healthz only. Metrics listen on another port. */
export function createServer(deps: ServerDeps): FastifyInstance {
  const { connectors, metrics, logger } = deps;
  let inFlight = 0;

  const app = Fastify({
    logger: false, // Fastify's request log would include the URL and headers we did not choose.
    bodyLimit: deps.maxBytes,
    requestTimeout: UPLOAD_TIMEOUT_MS,
    http: { connectionsCheckingInterval: 1000 },
  });
  app.decorateRequest('outcome', null);
  // Signatures cover the exact bytes, so nothing may parse the body first.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('*', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));

  app.setErrorHandler((err: FastifyError, req, reply) => {
    const provider = providerOf(req);
    const status = err.statusCode ?? 500;
    if (status === 413) {
      req.outcome = 'too_large';
      // Retries fail the same way, and Shopify may then drop the subscription.
      logger.error(
        { provider, bytes: req.headers['content-length'], limit: deps.maxBytes },
        'webhook refused: body too large',
      );
      return reply.code(413).send({ error: 'too_large' });
    }
    if (status >= 400 && status < 500) {
      req.outcome = 'invalid';
      logger.warn({ provider, err: err.code }, 'webhook refused: bad request');
      return reply.code(status).send({ error: 'invalid' });
    }
    req.outcome = 'unavailable';
    logger.error({ provider, err: describe(err) }, 'webhook not stored, provider will retry');
    return reply.code(503).send({ error: 'unavailable' });
  });
  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: 'not_found' }));

  app.get('/healthz', async () => ({ status: 'ok' }));

  app.post(
    '/webhooks/:provider',
    {
      // Runs before the body is read.
      onRequest: async (req, reply) => {
        if (!connectors.has(providerOf(req))) return reply.code(404).send({ error: 'not_found' });
        if (inFlight >= deps.maxInFlight) {
          req.outcome = 'overloaded';
          logger.warn({ provider: providerOf(req), inFlight }, 'webhook refused: too many at once');
          return reply.code(503).send({ error: 'unavailable' });
        }
        inFlight += 1;
        // `close` also fires when the sender hangs up; Fastify's onResponse may not.
        reply.raw.once('close', () => (inFlight -= 1));
      },
      onResponse: async (req, reply) => {
        if (!req.outcome) return; // unknown provider: never a metric label
        metrics.received.inc({ provider: providerOf(req), result: req.outcome });
        metrics.duration.observe({ provider: providerOf(req) }, reply.elapsedTime / 1000);
      },
    },
    async (req, reply) => {
      const provider = providerOf(req);
      const { webhooks } = connectors.get(provider)!;
      const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const inbound = { headers: singleHeaders(req), rawBody };

      if (!webhooks.verify(inbound)) {
        req.outcome = 'invalid_signature';
        logger.warn({ provider, bytes: rawBody.length }, 'webhook refused: invalid signature');
        return reply.code(401).send({ error: 'invalid_signature' });
      }
      let events: RawEvent[];
      try {
        events = webhooks.parse(inbound);
      } catch {
        // The error could quote the body.
        req.outcome = 'invalid';
        logger.error({ provider, bytes: rawBody.length }, 'webhook refused: signed but unreadable');
        return reply.code(400).send({ error: 'invalid' });
      }

      const results = await withDeadline(
        storeAll(deps, provider, events, rawBody),
        deps.deadlineMs ?? DEADLINE_MS,
      );
      req.outcome =
        (['accepted', 'duplicate'] as const).find((r) => results.includes(r)) ?? 'ignored';
      return reply.code(200).send({ status: 'ok' });
    },
  );
  return app;
}

/** One by one. If one fails, the provider sends all again and receipts skip those already stored. */
async function storeAll(
  deps: IngestDeps,
  provider: string,
  events: RawEvent[],
  rawBody: Buffer,
): Promise<IngestResult[]> {
  const results: IngestResult[] = [];
  for (const event of events) {
    // The exact bytes when we can: parsing and printing JSON again changes very large numbers.
    const body = events.length === 1 ? rawBody : Buffer.from(JSON.stringify(event.payload));
    results.push(await ingestEvent(deps, provider, event, body));
  }
  return results;
}

/** The work may still finish after the deadline. That is safe: the retry finds the receipt. */
async function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`not stored within ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

const providerOf = (req: FastifyRequest): string =>
  (req.params as { provider?: string }).provider ?? '';

function singleHeaders(req: FastifyRequest): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(req.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : v]),
  );
}

/** Drizzle's own message repeats the query and its parameters; the driver's is on `cause`. */
function describe(err: Error): string {
  return err.cause instanceof Error ? err.cause.message : err.message;
}
