import { Writable } from 'node:stream';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { ExchangeParams } from '@synchub/connector-sdk';
import { createShopifyConnector, signCallback } from '@synchub/connector-shopify';
import { createFakeConnector, signFakeCallback } from '@synchub/connector-sdk/testing';
import { createKeyring, decrypt, tokenAad } from '@synchub/crypto';
import { connectionCredentials, eq, withTenant } from '@synchub/db';
import { setupTestDb, type TestDb } from '@synchub/db/test-utils';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/bootstrap';
import { hashState } from '../src/connections/oauth-state';
import { testConfig } from './env';

const ORIGIN = 'http://localhost:3002';
const PASSWORD = 'correct-horse-battery-1';
const CALLBACK = '/v1/connections/fake/callback';
const EXCHANGE_TIMEOUT_MS = 300;

const fake = createFakeConnector();
const originalExchange = fake.auth.exchangeCode;
const SHOP = 'alice-shop.myshopify.com';
const SHOPIFY_SECRET = 'shopify-app-secret';
const shopifyFetch = vi.fn<typeof fetch>();
const shopify = createShopifyConnector({
  clientId: 'app-id',
  clientSecret: SHOPIFY_SECRET,
  fetch: shopifyFetch,
});
const logs: string[] = [];
let db: TestDb;
let app: NestFastifyApplication;
let config: ReturnType<typeof testConfig>;

interface Actor {
  cookie: string;
  userId: string;
  tenantId: string;
}
let alice: Actor; // owner of company A
let bob: Actor; // owner of company B

// ---------- helpers ----------
async function post(url: string, body: unknown, headers: Record<string, string> = {}) {
  const res = await app.inject({
    method: 'POST',
    url,
    headers: { origin: ORIGIN, ...headers },
    payload: body as object,
  });
  return { status: res.statusCode, json: res.json(), headers: res.headers };
}

async function owner(name: string): Promise<Actor> {
  const email = `${name}@oauth.io`;
  await post('/api/auth/sign-up/email', { email, password: PASSWORD, name });
  await db.admin.query('UPDATE users SET email_verified = true WHERE email = $1', [email]);
  const login = await post('/api/auth/sign-in/email', { email, password: PASSWORD });
  const cookie = [login.headers['set-cookie']]
    .flat()
    .map((c) => c!.split(';')[0])
    .join('; ');
  const userId = login.json.user.id as string;
  const company = await post('/v1/tenants', { name: `${name} co` }, { cookie });
  // Shortcut: the 2FA gate has its own test in the identity suite.
  await db.admin.query('UPDATE users SET two_factor_enabled = true WHERE id = $1', [userId]);
  return { cookie, userId, tenantId: company.json.id };
}

const start = (a: Actor, accountRef?: string, provider = 'fake') =>
  post(`/v1/connections/${provider}/start`, { accountRef }, { cookie: a.cookie });

/** Starts a connect and returns the query a genuine provider would send back. */
async function begin(a: Actor, account: string, code = 'code-1') {
  const res = await start(a, account);
  expect(res.status).toBe(200);
  const url = new URL(res.json.url);
  const query: Record<string, string> = {
    code,
    state: url.searchParams.get('state')!,
    account,
  };
  query.hmac = signFakeCallback(query);
  return { url, query };
}

/** Opens the callback and returns what the web app is told: "connected=fake" or "error=…". */
async function callback(headers: Record<string, string>, query: Record<string, string>) {
  const res = await app.inject({ method: 'GET', url: CALLBACK, query, headers });
  expect(res.statusCode).toBe(303);
  expect(res.headers['cache-control']).toBe('no-store');
  const url = new URL(res.headers.location as string);
  expect(url.origin + url.pathname).toBe(`${ORIGIN}/integrations`);
  return url.searchParams.toString();
}
const finish = (a: Actor, query: Record<string, string>) => callback({ cookie: a.cookie }, query);

const connectionsOf = async (account: string) =>
  (
    await db.admin.query(
      'SELECT id, tenant_id, status, error_code, scopes, connected_at FROM connections WHERE account_ref = $1',
      [account],
    )
  ).rows;

const tokenOf = async (tenantId: string, connectionId: string) => {
  const [row] = await withTenant(db.worker.db, tenantId, (tx) =>
    tx
      .select()
      .from(connectionCredentials)
      .where(eq(connectionCredentials.connectionId, connectionId)),
  );
  return decrypt(
    createKeyring({
      ENCRYPTION_KEYS: config.ENCRYPTION_KEYS,
      ENCRYPTION_ACTIVE_KEY_VERSION: '1',
    }),
    row!.encAccessToken,
    tokenAad(tenantId, connectionId, 'access_token'),
  );
};

let exchange: ReturnType<typeof vi.fn<(p: ExchangeParams) => ReturnType<typeof originalExchange>>>;

beforeAll(async () => {
  db = await setupTestDb('synchub_oauth_test');
  await db.admin.query(`INSERT INTO providers (code, name, enabled) VALUES ('fake','Fake',true)`);
  config = testConfig({
    DATABASE_URL: db.appUrl,
    BETTER_AUTH_URL: 'http://localhost:3000',
    WEB_ORIGIN: ORIGIN,
    LOG_LEVEL: 'debug',
    OAUTH_EXCHANGE_TIMEOUT_MS: String(EXCHANGE_TIMEOUT_MS),
  });
  const stream = new Writable({
    write(chunk, _enc, done) {
      logs.push(chunk.toString());
      done();
    },
  });
  app = await createApp(config, stream, {
    mailer: { send: async () => undefined },
    connectors: [fake, shopify],
  });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  alice = await owner('alice');
  bob = await owner('bob');
});

afterAll(async () => {
  await app?.close();
  await db?.close();
});

beforeEach(async () => {
  await db.admin.query('DELETE FROM oauth_states');
  exchange = vi.fn(originalExchange);
  fake.auth.exchangeCode = exchange;
});

// ---------- tests ----------
describe('a successful connect', () => {
  it('stores an active connection, an encrypted token, one audit row and one event', async () => {
    const { url, query } = await begin(alice, 'happy.fake.example', 'happy-code');
    expect(url.searchParams.get('redirect_uri')).toBe(`${ORIGIN}${CALLBACK}`);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    const { rows: states } = await db.admin.query('SELECT * FROM oauth_states');
    expect(states).toHaveLength(1);
    expect(states[0].state_hash).toBe(hashState(query.state!));
    expect(JSON.stringify(states)).not.toContain(query.state);

    expect(await finish(alice, query)).toBe('connected=fake');

    const [conn] = await connectionsOf('happy.fake.example');
    expect(conn).toMatchObject({
      tenant_id: alice.tenantId,
      status: 'active',
      scopes: ['read_things'],
    });
    expect(await tokenOf(alice.tenantId, conn.id)).toBe('fake-token-for-happy-code');
    // The api role itself cannot read the ciphertext back.
    await expect(
      withTenant(db.app.db, alice.tenantId, (tx) => tx.select().from(connectionCredentials)),
    ).rejects.toMatchObject({ cause: { code: '42501' } });

    const audit = await db.admin.query('SELECT * FROM audit_logs WHERE target_id = $1', [conn.id]);
    expect(audit.rows).toMatchObject([
      {
        action: 'connection.connected',
        actor_user_id: alice.userId,
        metadata: { provider: 'fake', accountRef: 'happy.fake.example' },
      },
    ]);
    const events = await db.admin.query('SELECT * FROM outbox_events WHERE aggregate_id = $1', [
      conn.id,
    ]);
    expect(events.rows).toMatchObject([
      { event_type: 'connection.activated', tenant_id: alice.tenantId, published_at: null },
    ]);
    expect((await db.admin.query('SELECT 1 FROM oauth_states')).rows).toHaveLength(0);
  });

  it('sends the exchange a PKCE verifier that matches the challenge', async () => {
    const { url, query } = await begin(alice, 'pkce.fake.example');
    await finish(alice, query);
    const { pkceVerifier, redirectUri } = exchange.mock.calls[0]![0];
    const { createHash } = await import('node:crypto');
    expect(createHash('sha256').update(pkceVerifier!).digest('base64url')).toBe(
      url.searchParams.get('code_challenge'),
    );
    expect(redirectUri).toBe(url.searchParams.get('redirect_uri'));
  });

  it('reconnecting keeps the connection id, replaces the token and clears the error', async () => {
    const account = 'again.fake.example';
    await finish(alice, (await begin(alice, account, 'first')).query);
    const [first] = await connectionsOf(account);
    await db.admin.query(
      `UPDATE connections SET status = 'needs_reauth', error_code = 'http_401',
         connected_at = '2026-01-01T00:00:00Z' WHERE id = $1`,
      [first.id],
    );
    await finish(alice, (await begin(alice, account, 'second')).query);
    expect(await connectionsOf(account)).toMatchObject([
      { id: first.id, status: 'active', error_code: null },
    ]);
    expect(await tokenOf(alice.tenantId, first.id)).toBe('fake-token-for-second');
    const [again] = await connectionsOf(account);
    expect(again.connected_at.getTime()).toBeGreaterThan(first.connected_at.getTime());
    const { rows } = await db.admin.query(
      'SELECT action FROM audit_logs WHERE target_id = $1 ORDER BY created_at',
      [first.id],
    );
    expect(rows.map((r) => r.action)).toEqual(['connection.connected', 'connection.reconnected']);
  });
});

describe('the state', () => {
  it('missing, forged or repeated: refused without calling the provider', async () => {
    const { query } = await begin(alice, 'forged.fake.example');
    expect(await finish(alice, { code: 'c', account: 'forged.fake.example' })).toBe(
      'error=invalid_state',
    );
    expect(await finish(alice, { ...query, state: 'made-up' })).toBe('error=invalid_state');
    const twice = await app.inject({
      method: 'GET',
      url: `${CALLBACK}?state=a&state=b`,
      headers: { cookie: alice.cookie },
    });
    expect(twice.headers.location).toBe(`${ORIGIN}/integrations?error=invalid_callback`);
    expect(exchange).not.toHaveBeenCalled();
  });

  it("CSRF: a victim who opens the attacker's callback link connects nothing", async () => {
    const { query } = await begin(bob, 'attacker.fake.example');
    expect(await finish(alice, query)).toBe('error=invalid_state');
    expect(exchange).not.toHaveBeenCalled();
    expect(await connectionsOf('attacker.fake.example')).toEqual([]);
  });

  it('CSRF inside one company: a colleague cannot finish a flow someone else started', async () => {
    const { query } = await begin(alice, 'colleague.fake.example');
    await db.admin.query('UPDATE oauth_states SET user_id = $1', [bob.userId]);
    expect(await finish(alice, query)).toBe('error=invalid_state');
  });

  it('works once, even when two copies arrive together', async () => {
    const { query } = await begin(alice, 'replay.fake.example');
    const results = await Promise.all([finish(alice, query), finish(alice, query)]);
    expect(results.sort()).toEqual(['connected=fake', 'error=invalid_state']);
    expect(await finish(alice, query)).toBe('error=invalid_state');
    expect(exchange).toHaveBeenCalledTimes(1);
  });

  it('expires after 10 minutes', async () => {
    const { query } = await begin(alice, 'late.fake.example');
    const { rows } = await db.admin.query(
      `SELECT extract(epoch FROM expires_at - now())::int AS ttl FROM oauth_states`,
    );
    expect(rows[0].ttl).toBeGreaterThan(590);
    expect(rows[0].ttl).toBeLessThanOrEqual(600);
    await db.admin.query(`UPDATE oauth_states SET expires_at = now() - interval '1 second'`);
    expect(await finish(alice, query)).toBe('error=expired_state');
    expect(exchange).not.toHaveBeenCalled();
  });

  it('switching company mid-flow saves nothing in either company', async () => {
    const { query } = await begin(alice, 'switch.fake.example');
    const second = await post('/v1/tenants', { name: 'Alice second' }, { cookie: alice.cookie });
    expect(second.status).toBe(201); // creating a company also makes it the active one
    expect(await finish(alice, query)).toBe('error=invalid_state');
    expect(await connectionsOf('switch.fake.example')).toEqual([]);
    await post('/v1/session/tenant', { tenantId: alice.tenantId }, { cookie: alice.cookie });
  });

  it('a start removes expired states and stops at 10 live ones', async () => {
    await begin(alice, 'old.fake.example');
    await db.admin.query(`UPDATE oauth_states SET expires_at = now() - interval '1 minute'`);
    for (let i = 0; i < 10; i++) await begin(alice, 'many.fake.example');
    const { rows } = await db.admin.query('SELECT 1 FROM oauth_states');
    expect(rows).toHaveLength(10);
    const eleventh = await start(alice, 'many.fake.example');
    expect(eleventh).toMatchObject({ status: 429, json: { error: 'too_many_attempts' } });
    expect((await start(bob, 'many.fake.example')).status).toBe(200);
  });
});

describe('who may connect', () => {
  it('a lost session or lost permission mid-flow redirects with a reason', async () => {
    const { query } = await begin(alice, 'guard.fake.example');
    expect(await callback({}, query)).toBe('error=session_expired');

    const setRole = (role: string) =>
      db.admin.query(
        `UPDATE memberships SET role_id = (SELECT id FROM roles WHERE name = $1)
         WHERE user_id = $2 AND tenant_id = $3`,
        [role, alice.userId, alice.tenantId],
      );
    await setRole('viewer');
    expect(await finish(alice, query)).toBe('error=forbidden');
    expect((await start(alice, 'guard.fake.example')).status).toBe(403);
    await setRole('owner');

    const mfa = (on: boolean) =>
      db.admin.query('UPDATE users SET two_factor_enabled = $1 WHERE id = $2', [on, alice.userId]);
    await mfa(false);
    expect(await finish(alice, query)).toBe('error=mfa_required');
    await mfa(true);
    expect(exchange).not.toHaveBeenCalled();
  });

  it('an API key cannot connect, even with the connections:write scope', async () => {
    const key = await post(
      '/v1/api-keys',
      { name: 'k', scopes: ['connections:write'] },
      { cookie: alice.cookie },
    );
    const headers = { authorization: `Bearer ${key.json.key}` };
    const res = await post(
      '/v1/connections/fake/start',
      { accountRef: 'key.fake.example' },
      headers,
    );
    expect(res).toMatchObject({ status: 403, json: { error: 'user_required' } });
    expect(await callback(headers, { state: 'x' })).toBe('error=user_required');
  });
});

describe('listing connections', () => {
  const list = async (headers: Record<string, string>) => {
    const res = await app.inject({ method: 'GET', url: '/v1/connections', headers });
    return { status: res.statusCode, json: res.json(), body: res.body };
  };

  it('shows the company its connected account, without any token field', async () => {
    const { query } = await begin(alice, 'listed.fake.example');
    expect(await finish(alice, query)).toBe('connected=fake');

    const res = await list({ cookie: alice.cookie });
    expect(res.status).toBe(200);
    const item = res.json.items.find(
      (i: { accountRef: string }) => i.accountRef === 'listed.fake.example',
    );
    expect(Object.keys(item).sort()).toEqual([
      'accountRef',
      'connectedAt',
      'createdAt',
      'errorCode',
      'id',
      'lastSyncedAt',
      'provider',
      'status',
    ]);
    expect(item).toMatchObject({ provider: 'fake', status: 'active', errorCode: null });
    expect(res.body).not.toMatch(/token|enc[A-Z_]/);
  });

  it('never shows another company its connections', async () => {
    const res = await list({ cookie: bob.cookie });
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.json.items)).not.toContain('listed.fake.example');
  });

  it('marks a tool available only when it is enabled and has a connector', async () => {
    const availability = async () => {
      const res = await list({ cookie: alice.cookie });
      return Object.fromEntries(
        res.json.providers.map((p: { code: string; available: boolean }) => [p.code, p.available]),
      );
    };
    // stripe has no connector here and is disabled by the seed.
    expect(await availability()).toMatchObject({ fake: true, shopify: true, stripe: false });

    await db.admin.query(`UPDATE providers SET enabled = true WHERE code = 'stripe'`);
    expect((await availability()).stripe).toBe(false);
    await db.admin.query(`UPDATE providers SET enabled = false WHERE code IN ('stripe', 'fake')`);
    expect((await availability()).fake).toBe(false);
    await db.admin.query(`UPDATE providers SET enabled = true WHERE code = 'fake'`);
  });

  it('a viewer may read but not connect, and no session is refused', async () => {
    const viewer = await owner('viola');
    await db.admin.query(
      `UPDATE memberships SET role_id = (SELECT id FROM roles WHERE name = 'viewer')
       WHERE user_id = $1`,
      [viewer.userId],
    );
    expect((await list({ cookie: viewer.cookie })).status).toBe(200);
    expect((await start(viewer, 'v.fake.example')).status).toBe(403);
    expect((await list({})).status).toBe(401);
  });
});

describe('start validation', () => {
  it('refuses unknown providers, providers without a connector, and disabled ones', async () => {
    expect((await start(alice, 'a.fake.example', 'nope')).status).toBe(404);
    expect((await start(alice, 'a.fake.example', 'stripe')).status).toBe(404);
    await db.admin.query(`UPDATE providers SET enabled = false WHERE code = 'fake'`);
    expect((await start(alice, 'a.fake.example')).status).toBe(404);
    await db.admin.query(`UPDATE providers SET enabled = true WHERE code = 'fake'`);
  });

  it.each([undefined, 'evil.com', 'a.fake.example.evil.com'])(
    'refuses the account %j',
    async (account) => {
      expect(await start(alice, account)).toMatchObject({
        status: 400,
        json: { error: 'invalid_account' },
      });
    },
  );
});

describe('the provider', () => {
  const shop = 'provider.fake.example';
  afterEach(async () => expect(await connectionsOf(shop)).toEqual([]));

  it('user clicks Cancel: access_denied, and the state is used up', async () => {
    const { query } = await begin(alice, shop);
    const cancelled = { state: query.state!, error: 'access_denied' };
    expect(await finish(alice, cancelled)).toBe('error=access_denied');
    expect(await finish(alice, query)).toBe('error=invalid_state');
  });

  it('bad signature or another account: no exchange', async () => {
    const first = await begin(alice, shop);
    expect(await finish(alice, { ...first.query, code: 'swapped' })).toBe('error=invalid_callback');
    const second = { ...(await begin(alice, shop)).query, account: 'other.fake.example' };
    expect(await finish(alice, { ...second, hmac: signFakeCallback(second) })).toBe(
      'error=invalid_callback',
    );
    expect(exchange).not.toHaveBeenCalled();
  });

  it('tokens for a different account than requested are refused', async () => {
    exchange.mockResolvedValue({
      tokens: { accessToken: 't', scopes: ['read_things'] },
      accountRef: 'other.fake.example',
    });
    expect(await finish(alice, (await begin(alice, shop)).query)).toBe('error=invalid_callback');
  });

  it.each([
    ['down', { status: 503 }, 'provider_unavailable'],
    ['rate limited', { status: 429 }, 'provider_unavailable'],
    ['rejecting the code', { status: 400 }, 'exchange_failed'],
    ['rejecting our app secret', { status: 401 }, 'exchange_failed'],
  ])('%s', async (_label, failure, expected) => {
    exchange.mockRejectedValue(failure);
    expect(await finish(alice, (await begin(alice, shop)).query)).toBe(`error=${expected}`);
    expect(exchange).toHaveBeenCalledTimes(1);
  });

  it('hanging: gives up at the time limit even if the connector ignores the signal', async () => {
    exchange.mockReturnValue(new Promise(() => undefined));
    const { query } = await begin(alice, shop);
    const began = Date.now();
    expect(await finish(alice, query)).toBe('error=provider_unavailable');
    expect(Date.now() - began).toBeLessThan(EXCHANGE_TIMEOUT_MS + 2_000);
  });

  it('fewer scopes than required: nothing saved', async () => {
    exchange.mockResolvedValue({ tokens: { accessToken: 't', scopes: [] }, accountRef: shop });
    expect(await finish(alice, (await begin(alice, shop)).query)).toBe('error=missing_scopes');
  });
});

describe('Shopify', () => {
  const grant = {
    access_token: 'shop-access',
    refresh_token: 'shop-refresh',
    expires_in: 3600,
    scope: 'read_orders,read_customers,read_products',
  };
  const returns = (body: object) =>
    shopifyFetch.mockImplementation(async () => new Response(JSON.stringify(body)));

  async function beginShopify(shop = SHOP) {
    const res = await start(alice, 'alice-shop', 'shopify');
    expect(res.status).toBe(200);
    const url = new URL(res.json.url);
    expect(url.host).toBe(SHOP);
    const query: Record<string, string> = {
      code: 'shop-code',
      shop,
      state: url.searchParams.get('state')!,
      timestamp: '1',
      host: 'YWRtaW4=',
    };
    query.hmac = signCallback(query, SHOPIFY_SECRET);
    return query;
  }
  async function finishShopify(query: Record<string, string>) {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/connections/shopify/callback',
      query,
      headers: { cookie: alice.cookie },
    });
    return new URL(res.headers.location as string).searchParams.toString();
  }

  beforeEach(() => {
    shopifyFetch.mockReset();
  });

  it('refuses a bad signature, another shop and missing scopes, saving nothing', async () => {
    returns(grant);
    const forged = await beginShopify();
    expect(await finishShopify({ ...forged, code: 'swapped' })).toBe('error=invalid_callback');
    const other = await beginShopify('other-shop.myshopify.com');
    expect(await finishShopify(other)).toBe('error=invalid_callback');
    expect(shopifyFetch).not.toHaveBeenCalled();

    returns({ ...grant, scope: 'read_orders' });
    expect(await finishShopify(await beginShopify())).toBe('error=missing_scopes');
    expect(await connectionsOf(SHOP)).toEqual([]);
  });

  it('stores both tokens encrypted, with the expiry', async () => {
    returns(grant);
    expect(await finishShopify(await beginShopify())).toBe('connected=shopify');

    const [connection] = await connectionsOf(SHOP);
    expect(connection).toMatchObject({ status: 'active', tenant_id: alice.tenantId });
    expect(await tokenOf(alice.tenantId, connection.id)).toBe('shop-access');
    const { rows } = await db.admin.query(
      'SELECT enc_refresh_token, expires_at FROM connection_credentials WHERE connection_id = $1',
      [connection.id],
    );
    expect(rows[0].enc_refresh_token).toMatch(/^v1\./);
    expect(rows[0].enc_refresh_token).not.toContain('shop-refresh');
    expect(rows[0].expires_at.getTime()).toBeGreaterThan(Date.now());
  });
});

describe('saving', () => {
  it('an account live in another company is refused, and works after that one disconnects', async () => {
    const shop = 'taken.fake.example';
    const revoke = vi.spyOn(fake.auth, 'revoke');
    await finish(bob, (await begin(bob, shop, 'bob-code')).query);
    const [bobs] = await connectionsOf(shop);

    expect(await finish(alice, (await begin(alice, shop)).query)).toBe('error=account_in_use');
    expect(await connectionsOf(shop)).toHaveLength(1);
    expect(await tokenOf(bob.tenantId, bobs.id)).toBe('fake-token-for-bob-code');
    expect(revoke).not.toHaveBeenCalled();

    await db.admin.query(`UPDATE connections SET status = 'disconnected' WHERE id = $1`, [bobs.id]);
    expect(await finish(alice, (await begin(alice, shop)).query)).toBe('connected=fake');
    // The old company cannot take it back while the new one is live.
    expect(await finish(bob, (await begin(bob, shop)).query)).toBe('error=account_in_use');
  });

  it('two connects of one new account at once give one connection, every time', async () => {
    for (let i = 0; i < 5; i++) {
      const shop = `race-${i}.fake.example`;
      const [a, b] = [await begin(alice, shop, 'a'), await begin(alice, shop, 'b')];
      const results = await Promise.all([finish(alice, a.query), finish(alice, b.query)]);
      expect(results).toEqual(['connected=fake', 'connected=fake']);
      expect(await connectionsOf(shop)).toHaveLength(1);
      await db.admin.query('DELETE FROM oauth_states');
    }
  });

  it('two companies racing for one account: exactly one wins', async () => {
    const shop = 'race-companies.fake.example';
    const [a, b] = [await begin(alice, shop), await begin(bob, shop)];
    const results = await Promise.all([finish(alice, a.query), finish(bob, b.query)]);
    expect(results.sort()).toEqual(['connected=fake', 'error=account_in_use']);
    expect(await connectionsOf(shop)).toHaveLength(1);
  });

  it('a database failure rolls everything back, and trying again works', async () => {
    const shop = 'dbfail.fake.example';
    await db.admin.query('REVOKE INSERT ON outbox_events FROM app_rw'); // the last write fails
    expect(await finish(alice, (await begin(alice, shop)).query)).toBe('error=save_failed');
    expect(await connectionsOf(shop)).toEqual([]);
    await db.admin.query('GRANT INSERT ON outbox_events TO app_rw');
    expect(await finish(alice, (await begin(alice, shop)).query)).toBe('connected=fake');
  });
});

describe('nothing secret leaks', () => {
  it('logs of good and failed connects hold no code, state, verifier or token', async () => {
    logs.length = 0;
    const good = await begin(alice, 'leak.fake.example', 'leak-code-1');
    await finish(alice, good.query);
    const { pkceVerifier } = exchange.mock.calls[0]![0];
    exchange.mockRejectedValue(new Error('boom access_token=fake-token-for-leak-code-2'));
    const bad = await begin(alice, 'leak.fake.example', 'leak-code-2');
    await finish(alice, bad.query);
    exchange.mockImplementation(originalExchange);
    await db.admin.query('REVOKE INSERT ON outbox_events FROM app_rw');
    const unsaved = await begin(alice, 'leak.fake.example', 'leak-code-3');
    expect(await finish(alice, unsaved.query)).toBe('error=save_failed');
    await db.admin.query('GRANT INSERT ON outbox_events TO app_rw');

    const text = logs.join('');
    expect(text).toContain('connection activated');
    expect(text).toContain('oauth code exchange failed');
    expect(text).toContain('saving the connection failed');
    for (const secret of ['leak-code', good.query.state!, bad.query.state!, pkceVerifier!, 'v1.1.'])
      expect(text).not.toContain(secret);
  });

  it('counts outcomes without tenant or caller-chosen labels', async () => {
    await app.inject({
      method: 'GET',
      url: '/v1/connections/made-up-provider/callback',
      headers: { cookie: alice.cookie },
    });
    const { body } = await app.inject({ method: 'GET', url: '/metrics' });
    const lines = body.split('\n').filter((l) => l.startsWith('oauth_events_total'));
    expect(lines.join()).toContain('outcome="connected"');
    expect(lines.join()).toContain('provider="unknown"');
    expect(body).not.toContain('made-up-provider');
    expect(body).not.toContain(alice.tenantId);
  });
});
