import { createHmac } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { setupTestDb, type TestDb } from '@synchub/db/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap';
import type { Mail } from '../src/identity/mailer';
import { testConfig } from './env';

const ORIGIN = 'http://localhost:3002';
const PASSWORD = 'correct-horse-battery-1';

let db: TestDb;
let app: NestFastifyApplication;
const outbox: Mail[] = [];

interface Actor {
  email: string;
  cookie: string;
  userId: string;
}

// ---------- helpers ----------
function cookieFrom(setCookie: string | string[] | undefined): string {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  return list.map((c) => c.split(';')[0]).join('; ');
}

async function call(
  method: 'GET' | 'POST' | 'DELETE',
  url: string,
  opts: { cookie?: string; bearer?: string; body?: unknown } = {},
) {
  const headers: Record<string, string> = { origin: ORIGIN };
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.bearer) headers.authorization = `Bearer ${opts.bearer}`;
  const res = await app.inject({
    method,
    url,
    headers,
    ...(opts.body !== undefined ? { payload: opts.body as object } : {}),
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let json: any = null;
  try {
    json = res.json();
  } catch {
    /* empty body */
  }
  return { status: res.statusCode, json, headers: res.headers };
}

const lastMail = (to: string) => [...outbox].reverse().find((m) => m.to === to)!;
const linkIn = (mail: Mail) => /https?:\/\/\S+/.exec(mail.text)![0];

/** Signs up, verifies the email from the captured message, and signs in. */
async function register(email: string, name = 'Test User'): Promise<Actor> {
  const signup = await call('POST', '/api/auth/sign-up/email', {
    body: { email, password: PASSWORD, name },
  });
  expect(signup.status).toBe(200);
  const early = await call('POST', '/api/auth/sign-in/email', {
    body: { email, password: PASSWORD },
  });
  expect(early.status).toBe(403); // email not verified yet
  const link = new URL(linkIn(lastMail(email)));
  const verify = await app.inject({ method: 'GET', url: link.pathname + link.search });
  expect([200, 302]).toContain(verify.statusCode);
  const login = await call('POST', '/api/auth/sign-in/email', {
    body: { email, password: PASSWORD },
  });
  expect(login.status).toBe(200);
  return { email, cookie: cookieFrom(login.headers['set-cookie']), userId: login.json.user.id };
}

/** Test shortcut: marks 2FA as enabled so the MFA gate does not get in the way. The real flow has its own test. */
async function skipMfa(a: Actor) {
  await db.admin.query('UPDATE users SET two_factor_enabled = true WHERE id = $1', [a.userId]);
}

async function company(a: Actor, name: string) {
  const res = await call('POST', '/v1/tenants', { cookie: a.cookie, body: { name } });
  expect(res.status).toBe(201);
  await skipMfa(a);
  return res.json.id as string;
}

// RFC 6238 TOTP (SHA-1, 30 s, 6 digits), enough to act as an authenticator app in tests.
function totp(base32: string): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of base32.replace(/=+$/, ''))
    bits += alphabet.indexOf(ch).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const h = createHmac('sha1', key).update(counter).digest();
  const o = h[h.length - 1]! & 0xf;
  const code = ((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0');
  return code;
}

beforeAll(async () => {
  db = await setupTestDb('synchub_api_test');
  app = await createApp(
    testConfig({
      DATABASE_URL: db.appUrl,
      BETTER_AUTH_URL: 'http://localhost:3000',
      WEB_ORIGIN: ORIGIN,
    }),
    undefined,
    { mailer: { send: async (m) => void outbox.push(m) } },
  );
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});

afterAll(async () => {
  await app?.close();
  await db?.close();
});

// ---------- tests ----------
describe('signup, verification and login', () => {
  it('requires a session for company routes and refuses a forged cookie', async () => {
    expect((await call('GET', '/v1/me')).status).toBe(401);
    expect((await call('GET', '/v1/members')).status).toBe(401);
    expect(
      (await call('GET', '/v1/me', { cookie: 'better-auth.session_token=forged.value' })).status,
    ).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/healthz' })).statusCode).toBe(200);
  });

  it('rejects weak passwords and unverified login, then lets a verified user in', async () => {
    const weak = await call('POST', '/api/auth/sign-up/email', {
      body: { email: 'weak@x.io', password: 'short', name: 'W' },
    });
    expect(weak.status).toBe(400);
    const u = await register('flow@x.io');
    const me = await call('GET', '/v1/me', { cookie: u.cookie });
    expect(me.status).toBe(200);
    expect(me.json.user.email).toBe('flow@x.io');
    expect(me.json.companies).toEqual([]);
  });

  it('creates a company, makes the caller owner and selects it automatically', async () => {
    const u = await register('owner1@x.io');
    const res = await call('POST', '/v1/tenants', {
      cookie: u.cookie,
      body: { name: 'Acme Shop' },
    });
    expect(res.status).toBe(201);
    expect(res.json).toMatchObject({ name: 'Acme Shop', role: 'owner', mfaSetupRequired: true });
    const me = await call('GET', '/v1/me', { cookie: u.cookie });
    expect(me.json.activeCompanyId).toBe(res.json.id);
    expect(me.json.role).toBe('owner');
    expect(me.json.mfaSetupRequired).toBe(true);
    expect(
      (await call('POST', '/v1/tenants', { cookie: u.cookie, body: { name: 'x' } })).status,
    ).toBe(400);
  });
});

describe('two-factor authentication', () => {
  it('blocks an owner until 2FA is enabled, then enforces the second factor at login', async () => {
    const u = await register('mfa@x.io');
    await call('POST', '/v1/tenants', { cookie: u.cookie, body: { name: 'MFA Co' } });

    const blocked = await call('GET', '/v1/members', { cookie: u.cookie });
    expect(blocked.status).toBe(403);
    expect(blocked.json.error).toBe('mfa_required');

    const enable = await call('POST', '/api/auth/two-factor/enable', {
      cookie: u.cookie,
      body: { password: PASSWORD },
    });
    expect(enable.status).toBe(200);
    const secret = new URL(enable.json.totpURI).searchParams.get('secret')!;
    const verify = await call('POST', '/api/auth/two-factor/verify-totp', {
      cookie: u.cookie,
      body: { code: totp(secret) },
    });
    expect(verify.status).toBe(200);
    const cookie = cookieFrom(verify.headers['set-cookie']) || u.cookie;

    expect((await call('GET', '/v1/members', { cookie })).status).toBe(200);

    // A fresh login now stops at the second-factor step instead of opening a session.
    const login = await call('POST', '/api/auth/sign-in/email', {
      body: { email: 'mfa@x.io', password: PASSWORD },
    });
    expect(login.json.twoFactorRedirect).toBe(true);
    expect(
      (await call('GET', '/v1/members', { cookie: cookieFrom(login.headers['set-cookie']) }))
        .status,
    ).toBe(401);
  });
});

describe('password reset', () => {
  it('sends a reset link, accepts a new password and invalidates the old one', async () => {
    const u = await register('reset@x.io');
    const ask = await call('POST', '/api/auth/request-password-reset', {
      body: { email: u.email, redirectTo: `${ORIGIN}/reset` },
    });
    expect(ask.status).toBe(200);
    const token = /reset-password\/([^?\s]+)/.exec(lastMail(u.email).text)![1]!;
    const done = await call('POST', '/api/auth/reset-password', {
      body: { newPassword: 'brand-new-password-9', token },
    });
    expect(done.status).toBe(200);
    expect(
      (
        await call('POST', '/api/auth/sign-in/email', {
          body: { email: u.email, password: PASSWORD },
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await call('POST', '/api/auth/sign-in/email', {
          body: { email: u.email, password: 'brand-new-password-9' },
        })
      ).status,
    ).toBe(200);
    // Same token cannot be reused.
    expect(
      (
        await call('POST', '/api/auth/reset-password', {
          body: { newPassword: 'another-password-77', token },
        })
      ).status,
    ).toBe(400);
  });
});

describe('invitations and roles', () => {
  it('invites a viewer who can read but not manage keys, and removal revokes access', async () => {
    const owner = await register('inv-owner@x.io');
    const tenant = await company(owner, 'Invite Co');

    const invited = await call('POST', '/v1/invitations', {
      cookie: owner.cookie,
      body: { email: 'Viewer@X.io', role: 'viewer' },
    });
    expect(invited.status).toBe(201);
    expect(JSON.stringify(invited.json)).not.toMatch(/token/i);
    expect(
      (
        await call('POST', '/v1/invitations', {
          cookie: owner.cookie,
          body: { email: 'z@x.io', role: 'owner' },
        })
      ).status,
    ).toBe(400);

    const mail = lastMail('viewer@x.io');
    const token = new URL(linkIn(mail)).searchParams.get('token')!;
    const viewer = await register('viewer@x.io');

    // Someone else cannot use the token; the same generic answer as an unknown token.
    const other = await register('stranger@x.io');
    expect(
      (await call('POST', '/v1/invitations/accept', { cookie: other.cookie, body: { token } }))
        .status,
    ).toBe(400);
    expect(
      (
        await call('POST', '/v1/invitations/accept', {
          cookie: viewer.cookie,
          body: { token: 'x'.repeat(43) },
        })
      ).status,
    ).toBe(400);

    const joined = await call('POST', '/v1/invitations/accept', {
      cookie: viewer.cookie,
      body: { token },
    });
    expect(joined.status).toBe(201);
    expect(joined.json).toMatchObject({ activeCompanyId: tenant, role: 'viewer' });
    expect(
      (await call('POST', '/v1/invitations/accept', { cookie: viewer.cookie, body: { token } }))
        .status,
    ).toBe(400); // single use

    expect((await call('GET', '/v1/members', { cookie: viewer.cookie })).status).toBe(200);
    expect(
      (
        await call('POST', '/v1/api-keys', {
          cookie: viewer.cookie,
          body: { name: 'k', scopes: ['data:read'] },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call('POST', '/v1/invitations', {
          cookie: viewer.cookie,
          body: { email: 'q@x.io', role: 'member' },
        })
      ).status,
    ).toBe(403);

    const removed = await call('DELETE', `/v1/members/${viewer.userId}`, { cookie: owner.cookie });
    expect(removed.status).toBe(200);
    expect((await call('GET', '/v1/members', { cookie: viewer.cookie })).status).toBe(403);
    expect(
      (await call('DELETE', `/v1/members/${owner.userId}`, { cookie: owner.cookie })).status,
    ).toBe(403); // owner cannot be removed
  });
});

describe('API keys', () => {
  it('creates a scoped key shown once, authenticates with it, and stops after revoke', async () => {
    const owner = await register('key-owner@x.io');
    const tenant = await company(owner, 'Key Co');

    expect(
      (
        await call('POST', '/v1/api-keys', {
          cookie: owner.cookie,
          body: { name: 'bad', scopes: ['members:write'] },
        })
      ).status,
    ).toBe(400);
    const created = await call('POST', '/v1/api-keys', {
      cookie: owner.cookie,
      body: { name: 'reader', scopes: ['data:read'], expiresInDays: 30 },
    });
    expect(created.status).toBe(201);
    const key = created.json.key as string;
    expect(key).toMatch(/^sh_[a-f0-9]{12}_/);

    const stored = await db.admin.query('SELECT key_hash FROM api_keys WHERE id = $1', [
      created.json.id,
    ]);
    expect(stored.rows[0].key_hash).not.toContain(key.split('_')[2]!);
    const list = await call('GET', '/v1/api-keys', { cookie: owner.cookie });
    expect(JSON.stringify(list.json)).not.toContain(key.split('_')[2]!);

    const who = await call('GET', '/v1/whoami', { bearer: key });
    expect(who.status).toBe(200);
    expect(who.json).toMatchObject({ type: 'api_key', tenantId: tenant, scopes: ['data:read'] });

    // Out-of-scope and human-only routes are closed to keys; forged and malformed keys are rejected.
    expect((await call('GET', '/v1/api-keys', { bearer: key })).status).toBe(403);
    expect((await call('GET', '/v1/me', { bearer: key })).status).toBe(401);
    const forged = `${key.slice(0, -4)}AAAA`;
    expect((await call('GET', '/v1/whoami', { bearer: forged })).status).toBe(401);
    expect((await call('GET', '/v1/whoami', { bearer: 'sh_nonsense' })).status).toBe(401);

    expect(
      (await call('DELETE', `/v1/api-keys/${created.json.id}`, { cookie: owner.cookie })).status,
    ).toBe(200);
    expect((await call('GET', '/v1/whoami', { bearer: key })).status).toBe(401);
    expect(
      (await call('DELETE', `/v1/api-keys/${created.json.id}`, { cookie: owner.cookie })).status,
    ).toBe(404); // already revoked
  });
});

describe('tenant isolation over HTTP', () => {
  it("tenant A's credentials never reach tenant B's data", async () => {
    const a = await register('iso-a@x.io');
    const b = await register('iso-b@x.io');
    const tenantA = await company(a, 'Iso A');
    const tenantB = await company(b, 'Iso B');

    const keyB = await call('POST', '/v1/api-keys', {
      cookie: b.cookie,
      body: { name: 'b-key', scopes: ['data:read'] },
    });
    const keyA = await call('POST', '/v1/api-keys', {
      cookie: a.cookie,
      body: { name: 'a-key', scopes: ['data:read'] },
    });
    await call('POST', '/v1/invitations', {
      cookie: b.cookie,
      body: { email: 'only-b@x.io', role: 'member' },
    });

    // Lists contain only the caller's own rows.
    const listA = await call('GET', '/v1/api-keys', { cookie: a.cookie });
    expect(listA.json.items.map((k: { name: string }) => k.name)).toEqual(['a-key']);
    expect(
      (await call('GET', '/v1/members', { cookie: a.cookie })).json.items.map(
        (m: { email: string }) => m.email,
      ),
    ).toEqual(['iso-a@x.io']);
    expect((await call('GET', '/v1/invitations', { cookie: a.cookie })).json.items).toEqual([]);
    const auditA = await call('GET', '/v1/audit-logs', { cookie: a.cookie });
    expect(JSON.stringify(auditA.json)).not.toContain(tenantB);

    // Another company's ids look like they do not exist.
    expect(
      (await call('DELETE', `/v1/api-keys/${keyB.json.id}`, { cookie: a.cookie })).status,
    ).toBe(404);
    expect((await call('DELETE', `/v1/members/${b.userId}`, { cookie: a.cookie })).status).toBe(
      404,
    );
    expect((await call('GET', '/v1/api-keys', { cookie: b.cookie })).json.items).toHaveLength(1);

    // A cannot switch into B, and a tenant id in the body or query is ignored.
    expect(
      (await call('POST', '/v1/session/tenant', { cookie: a.cookie, body: { tenantId: tenantB } }))
        .status,
    ).toBe(403);
    const tricky = await call('GET', `/v1/api-keys?tenant_id=${tenantB}`, { cookie: a.cookie });
    expect(tricky.json.items.map((k: { name: string }) => k.name)).toEqual(['a-key']);
    expect((await call('GET', '/v1/whoami', { bearer: keyA.json.key })).json.tenantId).toBe(
      tenantA,
    );

    // The database agrees: every row of A is stamped with A.
    const rows = await db.admin.query('SELECT DISTINCT tenant_id FROM api_keys WHERE name = $1', [
      'a-key',
    ]);
    expect(rows.rows).toEqual([{ tenant_id: tenantA }]);
  });

  it('a user in two companies switches between them and sees each company separately', async () => {
    const owner = await register('multi-owner@x.io');
    const t1 = await company(owner, 'Multi One');
    const other = await register('multi-other@x.io');
    const t2 = await company(other, 'Multi Two');
    await call('POST', '/v1/invitations', {
      cookie: other.cookie,
      body: { email: owner.email, role: 'member' },
    });
    const token = new URL(linkIn(lastMail(owner.email))).searchParams.get('token')!;
    expect(
      (await call('POST', '/v1/invitations/accept', { cookie: owner.cookie, body: { token } }))
        .status,
    ).toBe(201);

    const me = await call('GET', '/v1/me', { cookie: owner.cookie });
    expect(me.json.companies.map((c: { id: string }) => c.id).sort()).toEqual([t1, t2].sort());
    expect(me.json.activeCompanyId).toBe(t2);

    await call('POST', '/v1/session/tenant', { cookie: owner.cookie, body: { tenantId: t1 } });
    expect((await call('GET', '/v1/me', { cookie: owner.cookie })).json.role).toBe('owner');
    await call('POST', '/v1/session/tenant', { cookie: owner.cookie, body: { tenantId: t2 } });
    expect((await call('GET', '/v1/me', { cookie: owner.cookie })).json.role).toBe('member');
  });
});

describe('audit log', () => {
  it('records the key events of a company and exposes them to people with audit:read', async () => {
    const owner = await register('audit-owner@x.io');
    await company(owner, 'Audit Co');
    await call('POST', '/v1/api-keys', {
      cookie: owner.cookie,
      body: { name: 'k', scopes: ['data:read'] },
    });
    await call('POST', '/v1/invitations', {
      cookie: owner.cookie,
      body: { email: 'au@x.io', role: 'member' },
    });

    const res = await call('GET', '/v1/audit-logs', { cookie: owner.cookie });
    expect(res.status).toBe(200);
    const actions = res.json.items.map((i: { action: string }) => i.action);
    expect(actions).toEqual(
      expect.arrayContaining(['tenant.created', 'apikey.created', 'member.invited']),
    );

    const member = await register('au@x.io');
    const token = new URL(linkIn(lastMail('au@x.io'))).searchParams.get('token')!;
    await call('POST', '/v1/invitations/accept', { cookie: member.cookie, body: { token } });
    expect((await call('GET', '/v1/audit-logs', { cookie: member.cookie })).status).toBe(403); // members lack audit:read

    // Sensitive values never reach the trail.
    const raw = await db.admin.query('SELECT metadata::text AS m FROM audit_logs');
    for (const r of raw.rows) expect(r.m).not.toMatch(/sh_[a-f0-9]{12}_|password|token/i);
  });
});

describe('hardening against the real database', () => {
  it('/readyz reports Postgres as ready', async () => {
    const res = await app.inject({ method: 'GET', url: '/readyz' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', checks: { postgres: 'ok' } });
  });

  it('records the proxied client IP on the session and ignores a forged client IP header', async () => {
    await register('ip@x.io');
    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      // inject() connects from 127.0.0.1, a trusted proxy by default, like the web container.
      headers: {
        origin: ORIGIN,
        'x-forwarded-for': '198.51.100.7',
        'x-synchub-client-ip': '6.6.6.6',
      },
      payload: { email: 'ip@x.io', password: PASSWORD },
    });
    expect(login.statusCode).toBe(200);
    const { rows } = await db.admin.query(
      `SELECT s.ip_address FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE u.email = 'ip@x.io' ORDER BY s.created_at DESC LIMIT 1`,
    );
    expect(rows[0].ip_address).toBe('198.51.100.7');

    // A direct (untrusted) client cannot pick its IP with X-Forwarded-For.
    const direct = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      remoteAddress: '203.0.113.60',
      headers: { origin: ORIGIN, 'x-forwarded-for': '198.51.100.8' },
      payload: { email: 'ip@x.io', password: PASSWORD },
    });
    expect(direct.statusCode).toBe(200);
    const latest = await db.admin.query(
      `SELECT s.ip_address FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE u.email = 'ip@x.io' ORDER BY s.created_at DESC LIMIT 1`,
    );
    expect(latest.rows[0].ip_address).toBe('203.0.113.60');
  });

  it('limits password guessing per client IP', async () => {
    const limited = await createApp(
      testConfig({ DATABASE_URL: db.appUrl, WEB_ORIGIN: ORIGIN, RATE_LIMITS: 'on' }),
      undefined,
      { mailer: { send: async () => {} } },
    );
    await limited.init();
    await limited.getHttpAdapter().getInstance().ready();
    try {
      const attempt = (remoteAddress: string) =>
        limited.inject({
          method: 'POST',
          url: '/api/auth/sign-in/email',
          remoteAddress,
          headers: { origin: ORIGIN },
          payload: { email: 'flow@x.io', password: 'wrong-password-123' },
        });
      const codes: number[] = [];
      for (let i = 0; i < 7; i++) codes.push((await attempt('203.0.113.50')).statusCode);
      expect(codes.slice(0, 5).every((c) => c === 401)).toBe(true);
      expect(codes.slice(5)).toEqual([429, 429]);
      // Another client is not affected.
      expect((await attempt('203.0.113.51')).statusCode).toBe(401);
    } finally {
      await limited.close();
    }
  });
});
