import { connect } from 'node:net';
import type { AddressInfo } from 'node:net';
import { createFakeConnector, signFakeWebhook } from '@synchub/connector-sdk/testing';
import type { Db } from '@synchub/db';
import { createLogger } from '@synchub/observability';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ingestEvent } from './ingest';
import { createIngestionMetrics } from './metrics';
import { createServer, type ServerDeps } from './server';

vi.mock('./ingest', () => ({ ingestEvent: vi.fn() }));
const ingest = vi.mocked(ingestEvent);

let app: FastifyInstance;
let logs: string[];
let metrics: ReturnType<typeof createIngestionMetrics>;

function build(opts: Partial<ServerDeps> = {}) {
  const fake = createFakeConnector();
  metrics = createIngestionMetrics('test');
  app = createServer({
    db: {} as Db,
    store: { put: async () => undefined },
    logger: createLogger(
      { service: 'test', version: '0', env: 'test' },
      { write: (line: string) => void logs.push(line) },
    ),
    connectors: new Map([[fake.meta.provider, fake]]),
    metrics,
    maxBytes: 1024,
    maxInFlight: 2,
    ...opts,
  });
  return fake;
}

const BODY = '{"note":"private-body"}';
const headers = (body = BODY) => ({
  'content-type': 'application/json',
  'x-fake-event-id': 'evt-1',
  'x-fake-topic': 'things/create',
  'x-fake-account': 'a.fake.example',
  'x-fake-hmac': signFakeWebhook(body),
});
const send = (body = BODY, h: Record<string, string> = headers(body), provider = 'fake') =>
  app.inject({ method: 'POST', url: `/webhooks/${provider}`, headers: h, payload: body });
const counted = async (result: string) =>
  (await metrics.registry.metrics()).includes(`result="${result}"`);

beforeEach(() => {
  logs = [];
  ingest.mockReset().mockResolvedValue('accepted');
  build();
});
afterEach(() => app.close());

describe('webhook endpoint', () => {
  it.each(['accepted', 'duplicate', 'ignored'] as const)('answers 200 when %s', async (result) => {
    ingest.mockResolvedValue(result);
    expect((await send()).statusCode).toBe(200);
    expect(await counted(result)).toBe(true);
  });

  it('passes on the exact bytes, whatever the content type says', async () => {
    const body = '{ "id": 12345678901234567890 }';
    expect((await send(body, { ...headers(body), 'content-type': 'text/x-odd' })).statusCode).toBe(
      200,
    );
    expect(ingest.mock.calls[0]![3].toString()).toBe(body);
  });

  it('refuses a bad, missing or bodyless signature before doing any work', async () => {
    expect((await send(BODY, { ...headers(), 'x-fake-hmac': 'wrong' })).statusCode).toBe(401);
    const unsigned = { 'content-type': 'application/json', 'x-fake-event-id': 'evt-1' };
    expect((await send(BODY, unsigned)).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/webhooks/fake' })).statusCode).toBe(401);
    expect(ingest).not.toHaveBeenCalled();
    expect(await counted('invalid_signature')).toBe(true);
  });

  it('answers 400 to a signed body it cannot read', async () => {
    expect((await send('not json private-body')).statusCode).toBe(400);
    expect(await counted('invalid')).toBe(true);
    expect(logs.join('')).not.toContain('private-body');
  });

  it('answers 413 above the limit and logs an error', async () => {
    expect((await send('x'.repeat(2000))).statusCode).toBe(413);
    expect(await counted('too_large')).toBe(true);
    expect(logs.join('')).toContain('body too large');
  });

  it('answers 404 to an unknown provider and gives it no metric label', async () => {
    for (const p of ['nope', '__proto__']) {
      expect((await send(BODY, headers(), p)).statusCode).toBe(404);
    }
    expect(await metrics.registry.metrics()).not.toContain('nope');
  });

  it('answers 503 when storing fails, without query parameters in the log', async () => {
    ingest.mockRejectedValue(
      new Error('Failed query params: private-body', { cause: new Error('connection refused') }),
    );
    expect((await send()).statusCode).toBe(503);
    expect(await counted('unavailable')).toBe(true);
    expect(logs.join('')).toContain('connection refused');
    expect(logs.join('')).not.toContain('private-body');
  });

  it('answers 503 at the deadline', async () => {
    await app.close();
    build({ deadlineMs: 50 });
    ingest.mockReturnValue(new Promise(() => undefined));
    expect((await send()).statusCode).toBe(503);
  });

  it('answers 503 if any event of a batch fails', async () => {
    const fake = build();
    const one = {
      providerEventId: 'a',
      topic: 't',
      accountRef: 'x.fake.example',
      payload: { n: 1 },
    };
    vi.spyOn(fake.webhooks, 'parse').mockReturnValue([one, { ...one, providerEventId: 'b' }]);
    ingest.mockResolvedValueOnce('accepted').mockRejectedValueOnce(new Error('down'));
    expect((await send()).statusCode).toBe(503);
    expect(ingest.mock.calls[0]![3].toString()).toBe('{"n":1}');
  });

  it('refuses requests above the limit in flight, and frees the slot of a sender that hangs up', async () => {
    await app.listen({ host: '127.0.0.1', port: 0 });
    const { port } = app.server.address() as AddressInfo;
    // Two senders that announce a body and never send it.
    const stuck = [0, 1].map(() => {
      const s = connect(port, '127.0.0.1');
      s.on('error', () => undefined);
      s.write('POST /webhooks/fake HTTP/1.1\r\nhost: x\r\ncontent-length: 100\r\n\r\n{');
      return s;
    });
    const status = async () => (await send()).statusCode;
    await vi.waitFor(async () => expect(await status()).toBe(503));
    expect(await counted('overloaded')).toBe(true);
    stuck.forEach((s) => s.destroy());
    await vi.waitFor(async () => expect(await status()).toBe(200));
  });

  it('never logs the signature', async () => {
    await send();
    await send(BODY, { ...headers(), 'x-fake-hmac': 'wrong-signature' });
    expect(logs.join('')).not.toContain(signFakeWebhook(BODY));
    expect(logs.join('')).not.toContain('wrong-signature');
  });

  it('serves health but not metrics on the public port', async () => {
    expect((await app.inject('/healthz')).statusCode).toBe(200);
    expect((await app.inject('/metrics')).statusCode).toBe(404);
  });
});
