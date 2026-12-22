import { Controller, Get, Query } from '@nestjs/common';
import { auditLogs, desc } from '@synchub/db';
import { z } from '@synchub/config';

import { CurrentPrincipal, type Principal, RequirePermission } from '../identity/principal';
import { TenantService } from '../identity/tenant.service';
import { parse } from '../identity/validation';

const query = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50) });

@Controller('v1/audit-logs')
export class AuditController {
  constructor(private readonly tenants: TenantService) {}

  @Get()
  @RequirePermission('audit:read')
  async list(@CurrentPrincipal() p: Principal, @Query() q: unknown) {
    const { limit } = parse(query, q);
    const rows = await this.tenants.run(p, (tx) =>
      tx.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(limit),
    );
    return {
      items: rows.map((r) => ({
        id: r.id,
        action: r.action,
        actorType: r.actorType,
        actorUserId: r.actorUserId,
        targetType: r.targetType,
        targetId: r.targetId,
        createdAt: r.createdAt,
      })),
    };
  }
}
