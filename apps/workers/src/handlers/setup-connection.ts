import type { ConnectorError, WebhookSubscription } from '@synchub/connector-sdk';
import { and, connections, eq, sql, webhookSubscriptions, withTenant } from '@synchub/db';
import type { DomainEvent } from '@synchub/queue';
import { webhookAddress, type WorkerDeps } from '../deps';
import { toConnectorError } from '../errors';
import { freshTokens } from '../tokens';

/**
 * Handles `connection.activated`: subscribes the account to its webhooks. Safe to run twice, and
 * it reads the connection again instead of trusting the event, which may be old.
 */
export async function setupConnection(deps: WorkerDeps, event: DomainEvent): Promise<void> {
  const { db, connectors, ingestionUrl, logger } = deps;
  const { tenantId, aggregateId: connectionId } = event;

  const [conn] = await withTenant(db, tenantId, (tx) =>
    tx.select().from(connections).where(eq(connections.id, connectionId)),
  );
  if (conn?.status !== 'active') {
    logger.info({ status: conn?.status ?? 'missing' }, 'webhook setup skipped: not active');
    return;
  }
  const connector = connectors.get(conn.provider);
  if (!connector) {
    logger.warn({ provider: conn.provider }, 'webhook setup skipped: provider not configured');
    return;
  }
  if (!ingestionUrl) {
    logger.info({ provider: conn.provider }, 'webhook setup skipped: no INGESTION_PUBLIC_URL');
    return;
  }

  const ref = {
    tenantId,
    connectionId,
    accountRef: conn.accountRef,
    scopes: conn.scopes,
  };
  let subscriptions: WebhookSubscription[];
  try {
    const tokens = await freshTokens(deps, connector, ref);
    subscriptions = await connector.webhooks.register(
      { ...ref, tokens },
      connector.webhooks.topics,
      webhookAddress(ingestionUrl, conn.provider),
    );
  } catch (err) {
    const failure = toConnectorError(err, connector.classifyError);
    await recordFailure(deps, tenantId, conn, failure);
    throw failure;
  }

  await withTenant(db, tenantId, async (tx) => {
    for (const s of subscriptions) {
      const live = {
        externalId: s.externalId,
        address: s.address,
        status: 'active' as const,
        lastVerifiedAt: new Date(),
      };
      await tx
        .insert(webhookSubscriptions)
        .values({ tenantId, connectionId, topic: s.topic, ...live })
        .onConflictDoUpdate({
          target: [webhookSubscriptions.connectionId, webhookSubscriptions.topic],
          set: live,
        });
    }
  });
  logger.info({ provider: conn.provider, count: subscriptions.length }, 'webhooks registered');
}

/** Shows the owner a failure that retrying cannot fix. Other failures leave the status alone. */
async function recordFailure(
  { db }: WorkerDeps,
  tenantId: string,
  conn: typeof connections.$inferSelect,
  failure: ConnectorError,
): Promise<void> {
  if (failure.kind !== 'auth' && failure.kind !== 'permanent') return;
  await withTenant(db, tenantId, (tx) =>
    tx
      .update(connections)
      .set({
        status: failure.kind === 'auth' ? 'needs_reauth' : 'error',
        errorCode: failure.code ?? failure.kind,
      })
      .where(
        and(
          eq(connections.id, conn.id),
          // Unchanged since we read it: an owner who reconnected meanwhile has a new token, and
          // this failure is about the old one. Postgres keeps microseconds, a JS Date does not.
          eq(
            sql`date_trunc('milliseconds', ${connections.updatedAt})`,
            conn.updatedAt.toISOString(),
          ),
        ),
      ),
  );
}
