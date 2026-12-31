import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { Connector, ExchangeParams, ExchangeResult } from '@synchub/connector-sdk';
import { decrypt, encrypt, type Keyring, tokenAad } from '@synchub/crypto';
import {
  and,
  connectionCredentials,
  connections,
  eq,
  gt,
  lte,
  oauthStates,
  outboxEvents,
  providers,
  sql,
} from '@synchub/db';
import { AuditService } from '../audit/audit.service';
import { API_CONFIG, type ApiConfig } from '../config';
import type { Principal } from '../identity/principal';
import { TenantService } from '../identity/tenant.service';
import { CONNECTORS, type ConnectorRegistry, KEYRING } from './connector-registry';
import { OAuthFlowError } from './oauth-error';
import {
  hashState,
  MAX_LIVE_STATES,
  newPkce,
  newState,
  pkceAad,
  STATE_TTL_MS,
} from './oauth-state';

type OAuthState = typeof oauthStates.$inferSelect;

@Injectable()
export class OAuthService {
  private readonly log = new Logger('OAuth');

  constructor(
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    @Inject(CONNECTORS) private readonly connectors: ConnectorRegistry,
    @Inject(KEYRING) private readonly keyring: Keyring,
    private readonly tenants: TenantService,
    private readonly audit: AuditService,
  ) {}

  /** Saves a one-time state and returns the provider URL to send the browser to. */
  async start(p: Principal, provider: string, accountInput?: string): Promise<string> {
    const connector = this.connectors.get(provider);
    if (!connector) throw new NotFoundException({ error: 'provider_not_available' });
    const accountRef = this.accountFor(connector, accountInput);

    const { state, stateHash } = newState();
    const pkce = connector.meta.authType === 'oauth2_pkce' ? newPkce() : undefined;
    const now = new Date();

    await this.tenants.run(p, async (tx) => {
      const [row] = await tx
        .select({ enabled: providers.enabled })
        .from(providers)
        .where(eq(providers.code, provider));
      if (!row?.enabled) throw new NotFoundException({ error: 'provider_not_available' });

      await tx.delete(oauthStates).where(lte(oauthStates.expiresAt, now));
      const live = await tx.$count(
        oauthStates,
        and(eq(oauthStates.userId, p.userId!), gt(oauthStates.expiresAt, now)),
      );
      if (live >= MAX_LIVE_STATES) {
        throw new HttpException({ error: 'too_many_attempts' }, HttpStatus.TOO_MANY_REQUESTS);
      }
      await tx.insert(oauthStates).values({
        stateHash,
        tenantId: p.tenantId!,
        userId: p.userId!,
        provider,
        accountRef,
        encPkceVerifier: pkce && encrypt(this.keyring, pkce.verifier, pkceAad(stateHash)),
        expiresAt: new Date(now.getTime() + STATE_TTL_MS),
      });
    });

    return connector.auth.authorizeUrl({
      state,
      redirectUri: this.redirectUri(provider),
      pkceChallenge: pkce?.challenge,
      accountRef,
    });
  }

  /** Finishes a connect. Throws OAuthFlowError for every expected way it can end badly. */
  async complete(
    p: Principal,
    provider: string,
    query: Readonly<Record<string, string>>,
  ): Promise<void> {
    const connector = this.connectors.get(provider);
    if (!connector || !query.state) throw new OAuthFlowError('invalid_state');

    // Used up first, in its own transaction: whatever happens next, this link cannot work twice.
    const saved = await this.consumeState(p, provider, query.state);
    if (saved.expiresAt.getTime() <= Date.now()) throw new OAuthFlowError('expired_state');

    if (query.error) {
      throw new OAuthFlowError(
        query.error === 'access_denied' ? 'access_denied' : 'exchange_failed',
      );
    }
    const accountRef = saved.accountRef ?? undefined;
    if (connector.auth.verifyCallback?.({ query, accountRef }) === false || !query.code) {
      throw new OAuthFlowError('invalid_callback');
    }

    const result = await this.exchange(connector, {
      code: query.code,
      redirectUri: this.redirectUri(provider),
      accountRef,
      pkceVerifier: saved.encPkceVerifier
        ? decrypt(this.keyring, saved.encPkceVerifier, pkceAad(saved.stateHash))
        : undefined,
    });
    if (accountRef && result.accountRef !== accountRef) {
      throw new OAuthFlowError('invalid_callback');
    }
    if (connector.meta.scopes.some((s) => !result.tokens.scopes.includes(s))) {
      throw new OAuthFlowError('missing_scopes');
    }
    await this.save(p, provider, result);
  }

  private accountFor(connector: Connector, input?: string): string | undefined {
    if (!connector.auth.normalizeAccountRef) return undefined;
    const accountRef = connector.auth.normalizeAccountRef(input ?? '');
    if (!accountRef) throw new BadRequestException({ error: 'invalid_account' });
    return accountRef;
  }

  /** Must be identical in the authorize URL and the exchange, so it is built in one place. */
  private redirectUri(provider: string): string {
    return new URL(`/v1/connections/${provider}/callback`, this.config.WEB_ORIGIN).toString();
  }

  /**
   * One atomic DELETE, so two copies of a callback cannot both pass. RLS adds the company check:
   * a state started in another company is simply not found.
   */
  private async consumeState(p: Principal, provider: string, state: string): Promise<OAuthState> {
    const [row] = await this.tenants.run(p, (tx) =>
      tx
        .delete(oauthStates)
        .where(
          and(
            eq(oauthStates.stateHash, hashState(state)),
            eq(oauthStates.userId, p.userId!),
            eq(oauthStates.provider, provider),
          ),
        )
        .returning(),
    );
    if (!row) throw new OAuthFlowError('invalid_state');
    return row;
  }

  /** Not retried: a code works once, so the user starts again instead. */
  private async exchange(connector: Connector, params: ExchangeParams): Promise<ExchangeResult> {
    const signal = AbortSignal.timeout(this.config.OAUTH_EXCHANGE_TIMEOUT_MS);
    // Raced as well as passed down, so a connector that ignores the signal cannot hang the request.
    const timedOut = new Promise<never>((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason as Error), { once: true });
    });
    try {
      return await Promise.race([connector.auth.exchangeCode({ ...params, signal }), timedOut]);
    } catch (err) {
      const e = connector.classifyError(err);
      this.log.warn({
        msg: 'oauth code exchange failed',
        provider: connector.meta.provider,
        kind: e.kind,
        code: e.code,
        http_status: e.httpStatus,
      });
      const transient = e.kind === 'retryable' || e.kind === 'rate_limited';
      throw new OAuthFlowError(transient ? 'provider_unavailable' : 'exchange_failed');
    }
  }

  /** Connection, encrypted tokens, audit row and domain event: all or nothing. */
  private async save(p: Principal, provider: string, result: ExchangeResult): Promise<void> {
    const tenantId = p.tenantId!;
    const { tokens, accountRef } = result;
    try {
      const connectionId = await this.tenants.run(p, async (tx) => {
        // One save at a time per provider account. Without it, two inserts of the same new account
        // could trip connections_live_account_uq and look like another company owns it.
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${provider}|${accountRef}`}, 0))`,
        );
        const sameAccount = and(
          eq(connections.provider, provider),
          eq(connections.accountRef, accountRef),
        );
        const [before] = await tx
          .select({ id: connections.id })
          .from(connections)
          .where(sameAccount);
        const live = {
          status: 'active' as const,
          scopes: tokens.scopes,
          errorCode: null,
          connectedAt: sql`now()`,
        };
        const [row] = before
          ? await tx
              .update(connections)
              .set(live)
              .where(eq(connections.id, before.id))
              .returning({ id: connections.id })
          : await tx
              .insert(connections)
              .values({ tenantId, provider, accountRef, ...live })
              .returning({ id: connections.id });
        const id = row!.id;

        const secrets = {
          encAccessToken: encrypt(
            this.keyring,
            tokens.accessToken,
            tokenAad(tenantId, id, 'access_token'),
          ),
          encRefreshToken: tokens.refreshToken
            ? encrypt(this.keyring, tokens.refreshToken, tokenAad(tenantId, id, 'refresh_token'))
            : null,
          masterKeyVersion: this.keyring.activeVersion,
          expiresAt: tokens.expiresAt ?? null,
        };
        // Literal values, not `excluded.*`: this role may write the ciphertext but not read it.
        await tx
          .insert(connectionCredentials)
          .values({ connectionId: id, tenantId, ...secrets })
          .onConflictDoUpdate({ target: connectionCredentials.connectionId, set: secrets });

        await this.audit.record(tx, p, {
          tenantId,
          action: before ? 'connection.reconnected' : 'connection.connected',
          targetType: 'connection',
          targetId: id,
          metadata: { provider, accountRef },
        });
        await tx.insert(outboxEvents).values({
          tenantId,
          aggregateType: 'connection',
          aggregateId: id,
          eventType: 'connection.activated',
          payload: { provider },
        });
        return id;
      });
      this.log.log({
        msg: 'connection activated',
        provider,
        tenant_id: tenantId,
        connection_id: connectionId,
      });
    } catch (err) {
      const pg = pgErrorOf(err);
      // Live in another company. The new token is dropped, not revoked: revoking could cut off
      // that company, whose token belongs to the same app installation.
      if (pg?.code === '23505' && pg.constraint === 'connections_live_account_uq') {
        throw new OAuthFlowError('account_in_use');
      }
      // Only the code: Drizzle's message repeats the query parameters.
      this.log.error({
        msg: 'saving the connection failed',
        provider,
        tenant_id: tenantId,
        error_name: err instanceof Error ? err.name : 'unknown',
        pg_code: pg?.code,
      });
      throw new OAuthFlowError('save_failed');
    }
  }
}

/** Drizzle wraps driver errors; the Postgres code and constraint are on `cause`. */
function pgErrorOf(err: unknown): { code?: string; constraint?: string } | undefined {
  const cause = err instanceof Error ? (err.cause ?? err) : undefined;
  return cause as { code?: string; constraint?: string } | undefined;
}
