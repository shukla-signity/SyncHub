import type { Connector } from '@synchub/connector-sdk';
import type { Keyring } from '@synchub/crypto';
import type { Db } from '@synchub/db';
import type { Logger } from '@synchub/observability';

/** What job handlers need. Tests pass a fake connector and a test database. */
export interface WorkerDeps {
  db: Db;
  keyring: Keyring;
  /** Connectors by provider code. */
  connectors: ReadonlyMap<string, Connector>;
  /** Public address of the ingestion service. Unset: webhook setup is skipped. */
  ingestionUrl?: string;
  logger: Logger;
}

/** Where a provider sends its webhooks. */
export const webhookAddress = (ingestionUrl: string, provider: string): string =>
  new URL(`/webhooks/${provider}`, ingestionUrl).toString();
