import { type Connector, ConnectorError, type TokenSet } from '@synchub/connector-sdk';
import { decrypt, encrypt, tokenAad } from '@synchub/crypto';
import { connectionCredentials, eq, withTenant } from '@synchub/db';
import type { WorkerDeps } from './deps';

/** Refreshed this long before expiry, so a token does not run out in the middle of a job. */
export const REFRESH_MARGIN_MS = 5 * 60_000;

export interface ConnectionRef {
  tenantId: string;
  connectionId: string;
  accountRef: string;
  scopes: string[];
}

/**
 * The connection's tokens, refreshed first when they are about to expire.
 *
 * The row stays locked during the refresh. Providers rotate the refresh token, so two refreshes at
 * once could leave us holding a dead one; the second caller waits here and finds the new token.
 * The connector's own request timeout limits how long the lock is held.
 *
 * Only `connection_credentials` is locked. The api locks `connections` first and then this table,
 * so touching `connections` here could deadlock with a reconnect.
 */
export async function freshTokens(
  { db, keyring }: Pick<WorkerDeps, 'db' | 'keyring'>,
  connector: Connector,
  conn: ConnectionRef,
): Promise<TokenSet> {
  const { tenantId, connectionId } = conn;
  const accessAad = tokenAad(tenantId, connectionId, 'access_token');
  const refreshAad = tokenAad(tenantId, connectionId, 'refresh_token');

  return withTenant(db, tenantId, async (tx) => {
    const mine = eq(connectionCredentials.connectionId, connectionId);
    const [row] = await tx.select().from(connectionCredentials).where(mine).for('update');
    if (!row) {
      throw new ConnectorError({
        kind: 'auth',
        code: 'no_credentials',
        message: 'This connection has no stored tokens',
        provider: connector.meta.provider,
      });
    }
    const tokens: TokenSet = {
      accessToken: decrypt(keyring, row.encAccessToken, accessAad),
      refreshToken: row.encRefreshToken
        ? decrypt(keyring, row.encRefreshToken, refreshAad)
        : undefined,
      expiresAt: row.expiresAt ?? undefined,
      scopes: conn.scopes,
    };
    if (!row.expiresAt || row.expiresAt.getTime() - Date.now() > REFRESH_MARGIN_MS) return tokens;

    const next = await connector.auth.refresh({
      tenantId,
      connectionId,
      accountRef: conn.accountRef,
      tokens,
    });
    await tx
      .update(connectionCredentials)
      .set({
        encAccessToken: encrypt(keyring, next.accessToken, accessAad),
        encRefreshToken: next.refreshToken ? encrypt(keyring, next.refreshToken, refreshAad) : null,
        masterKeyVersion: keyring.activeVersion,
        expiresAt: next.expiresAt ?? null,
      })
      .where(mine);
    return next;
  });
}
