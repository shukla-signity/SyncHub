import type { ConnectionContext } from '@synchub/connector-sdk';
import { z } from 'zod';
import {
  classifyShopifyError,
  costSchema,
  graphqlError,
  graphqlErrorsSchema,
  httpError,
  shopifyError,
} from './errors';
import { assertShop } from './shop';

/** Pinned. Supported until October 2027; upgrade on purpose, never "latest". */
export const API_VERSION = '2026-10';
const REQUEST_TIMEOUT_MS = 10_000;

export type Fetch = typeof globalThis.fetch;

const envelopeSchema = z.object({
  // Absent when the whole query failed.
  data: z.unknown().optional(),
  errors: graphqlErrorsSchema.optional(),
  // A cost we cannot read only costs us the exact wait time, so it must not fail the call.
  extensions: z.object({ cost: costSchema.optional().catch(undefined) }).optional(),
});

export class ShopifyClient {
  constructor(private readonly fetch: Fetch) {}

  /** Runs one Admin API query. The caller must have refreshed an expired token already. */
  async graphql<S extends z.ZodType>(
    ctx: ConnectionContext,
    query: string,
    variables: Record<string, unknown>,
    dataSchema: S,
  ): Promise<z.infer<S>> {
    const res = await this.post(ctx.accountRef, `/admin/api/${API_VERSION}/graphql.json`, {
      headers: {
        'content-type': 'application/json',
        'x-shopify-access-token': ctx.tokens.accessToken,
      },
      body: JSON.stringify({ query, variables }),
    });
    if (!res.ok) throw await failed(res);
    const { data, errors, extensions } = await readJson(res, envelopeSchema);
    if (errors?.length) throw graphqlError(errors, extensions?.cost);
    return check(dataSchema, data);
  }

  /** The OAuth token endpoint: code exchange and refresh. */
  async token<S extends z.ZodType>(
    shop: string | undefined,
    form: Record<string, string>,
    schema: S,
    signal?: AbortSignal,
  ): Promise<z.infer<S>> {
    const res = await this.post(assertShop(shop), '/admin/oauth/access_token', {
      headers: { accept: 'application/json' },
      body: new URLSearchParams(form),
      signal,
    });
    if (res.ok) return readJson(res, schema);
    const body = z.object({ error: z.string() }).safeParse(await res.json().catch(() => null));
    if (body.data?.error === 'invalid_grant') {
      throw shopifyError('auth', 'invalid_grant', 'Shopify no longer accepts this grant');
    }
    throw responseError(res);
  }

  private post(
    shop: string,
    path: string,
    init: { headers: Record<string, string>; body: string | URLSearchParams; signal?: AbortSignal },
  ): Promise<Response> {
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    return this.fetch(`https://${assertShop(shop)}${path}`, {
      method: 'POST',
      headers: init.headers,
      body: init.body,
      // Following a redirect could hand the secret or token to another host.
      redirect: 'manual',
      signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
    }).catch(rethrowClassified);
  }
}

/** Network failures and timeouts leave the connector classified like every other failure. */
function rethrowClassified(err: unknown): never {
  throw classifyShopifyError(err);
}

/** Frees the connection, then describes the failure. */
async function failed(res: Response) {
  await res.body?.cancel().catch(() => undefined);
  return responseError(res);
}

function responseError(res: Response) {
  return res.status >= 400
    ? httpError(res.status, res.headers)
    : shopifyError('permanent', 'unexpected_redirect', `Unexpected HTTP ${res.status}`);
}

async function readJson<S extends z.ZodType>(res: Response, schema: S): Promise<z.infer<S>> {
  const text = await res.text().catch(rethrowClassified);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw invalidResponse();
  }
  return check(schema, json);
}

function check<S extends z.ZodType>(schema: S, value: unknown): z.infer<S> {
  const parsed = schema.safeParse(value);
  // The zod error is dropped on purpose: this body can hold tokens.
  if (!parsed.success) throw invalidResponse();
  return parsed.data;
}

const invalidResponse = () =>
  shopifyError('retryable', 'invalid_response', 'Shopify sent an unexpected response body');
