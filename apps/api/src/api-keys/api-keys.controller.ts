import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import { and, apiKeys, desc, eq, isNull } from '@synchub/db';
import { z } from '@synchub/config';

import { AuditService } from '../audit/audit.service';
import { API_KEY_SCOPES, generateApiKey } from '../identity/api-key-secret';
import { CurrentPrincipal, type Principal, RequirePermission } from '../identity/principal';
import { TenantService } from '../identity/tenant.service';
import { parse } from '../identity/validation';
import { METRICS, type ApiMetrics } from '../metrics/metrics';

const create = z.object({
  name: z.string().trim().min(1).max(80),
  scopes: z.array(z.enum(API_KEY_SCOPES)).min(1).max(API_KEY_SCOPES.length),
  expiresInDays: z.number().int().min(1).max(365).optional(),
});
const uuid = z.string().uuid();

@Controller('v1')
export class ApiKeysController {
  constructor(
    @Inject(METRICS) private readonly metrics: ApiMetrics,
    private readonly tenants: TenantService,
    private readonly audit: AuditService,
  ) {}

  @Get('api-keys')
  @RequirePermission('apikeys:read')
  async list(@CurrentPrincipal() p: Principal) {
    const rows = await this.tenants.run(p, (tx) =>
      tx
        .select({
          id: apiKeys.id,
          name: apiKeys.name,
          prefix: apiKeys.prefix,
          scopes: apiKeys.scopes,
          lastUsedAt: apiKeys.lastUsedAt,
          expiresAt: apiKeys.expiresAt,
          revokedAt: apiKeys.revokedAt,
          createdAt: apiKeys.createdAt,
        })
        .from(apiKeys)
        .orderBy(desc(apiKeys.createdAt)),
    );
    return { items: rows };
  }

  /** The full key is returned once, here. Only its hash is stored. */
  @Post('api-keys')
  @RequirePermission('apikeys:write')
  async createKey(@CurrentPrincipal() p: Principal, @Body() body: unknown) {
    const input = parse(create, body);
    const { key, prefix, hash } = generateApiKey();
    const expiresAt = input.expiresInDays
      ? new Date(Date.now() + input.expiresInDays * 86_400_000)
      : null;

    const row = await this.tenants.run(p, async (tx) => {
      const [r] = await tx
        .insert(apiKeys)
        .values({
          tenantId: p.tenantId!,
          name: input.name,
          prefix,
          keyHash: hash,
          scopes: input.scopes,
          expiresAt,
        })
        .returning({ id: apiKeys.id });
      await this.audit.record(tx, p, {
        tenantId: p.tenantId!,
        action: 'apikey.created',
        targetType: 'api_key',
        targetId: r!.id,
        metadata: { scopes: input.scopes },
      });
      return r!;
    });
    this.metrics.identityEvents.inc({ event: 'api_key_created' });
    return { id: row.id, name: input.name, prefix, scopes: input.scopes, expiresAt, key };
  }

  @Delete('api-keys/:id')
  @RequirePermission('apikeys:write')
  async revoke(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    if (!uuid.safeParse(id).success) throw new NotFoundException();
    await this.tenants.run(p, async (tx) => {
      // Another company's key is invisible under RLS, so it is simply "not found".
      const done = await tx
        .update(apiKeys)
        .set({ revokedAt: new Date() })
        .where(and(eq(apiKeys.id, id), isNull(apiKeys.revokedAt)))
        .returning({ id: apiKeys.id });
      if (done.length === 0) throw new NotFoundException();
      await this.audit.record(tx, p, {
        tenantId: p.tenantId!,
        action: 'apikey.revoked',
        targetType: 'api_key',
        targetId: id,
      });
    });
    this.metrics.identityEvents.inc({ event: 'api_key_revoked' });
    return { revoked: true };
  }
}
