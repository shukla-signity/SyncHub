import type { Connector } from '@synchub/connector-sdk';

export const CONNECTORS = Symbol('CONNECTORS');
export const KEYRING = Symbol('KEYRING');

/** Connectors by provider code. A provider in the database without one here cannot be connected. */
export type ConnectorRegistry = ReadonlyMap<string, Connector>;

export function createRegistry(connectors: readonly Connector[]): ConnectorRegistry {
  return new Map(connectors.map((c) => [c.meta.provider, c]));
}
