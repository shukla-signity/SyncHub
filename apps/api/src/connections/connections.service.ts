import { Inject, Injectable } from '@nestjs/common';
import { asc, connections, desc, providers } from '@synchub/db';
import type { Principal } from '../identity/principal';
import { TenantService } from '../identity/tenant.service';
import { CONNECTORS, type ConnectorRegistry } from './connector-registry';

@Injectable()
export class ConnectionsService {
  constructor(
    @Inject(CONNECTORS) private readonly connectors: ConnectorRegistry,
    private readonly tenants: TenantService,
  ) {}

  /**
   * The tool catalogue and the active company's connections. Columns are listed one by one, and
   * the credentials table is never touched, so nothing secret can end up in the response.
   */
  async list(p: Principal) {
    const { catalogue, items } = await this.tenants.run(p, async (tx) => ({
      catalogue: await tx
        .select({ code: providers.code, name: providers.name, enabled: providers.enabled })
        .from(providers)
        .orderBy(asc(providers.name)),
      items: await tx
        .select({
          id: connections.id,
          provider: connections.provider,
          accountRef: connections.accountRef,
          status: connections.status,
          errorCode: connections.errorCode,
          lastSyncedAt: connections.lastSyncedAt,
          createdAt: connections.createdAt,
          connectedAt: connections.connectedAt,
        })
        .from(connections)
        .orderBy(desc(connections.createdAt)),
    }));

    return {
      // The same rule as OAuthService.start: enabled, and this api has a connector for it.
      providers: catalogue.map(({ code, name, enabled }) => ({
        code,
        name,
        available: enabled && this.connectors.has(code),
      })),
      items,
    };
  }
}
