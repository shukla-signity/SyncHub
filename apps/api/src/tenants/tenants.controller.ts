import { randomBytes } from 'node:crypto';
import { Body, Controller, ForbiddenException, Get, Inject, Post } from '@nestjs/common';
import {
  eq,
  sql,
  type DbHandle,
  roles,
  sessions,
  tenants,
  tenantSettings,
  memberships,
  membershipAccess,
  userMemberships,
} from '@synchub/db';
import { z } from '@synchub/config';

import { v7 } from 'uuid';
import { AuditService } from '../audit/audit.service';
import { METRICS, type ApiMetrics } from '../metrics/metrics';
import { Authenticated, CurrentPrincipal, type Principal } from '../identity/principal';
import { DB } from '../identity/tokens';
import { parse } from '../identity/validation';

const createTenant = z.object({ name: z.string().trim().min(2).max(80) });
const switchTenant = z.object({ tenantId: z.string().uuid() });

function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `${base || 'company'}-${randomBytes(2).toString('hex')}`;
}

@Controller('v1')
export class TenantsController {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(METRICS) private readonly metrics: ApiMetrics,
    private readonly audit: AuditService,
  ) {}

  /** Who am I, which companies do I belong to, and which one is active. */
  @Get('me')
  @Authenticated()
  async me(@CurrentPrincipal() p: Principal) {
    const list = await userMemberships(this.handle.db, p.userId!);
    const active = list.filter((m) => m.status === 'active');
    let tenantId = p.tenantId;
    // One company only: select it automatically so the user lands straight in it.
    if (!tenantId && active.length === 1) {
      tenantId = active[0]!.tenantId;
      await this.handle.db
        .update(sessions)
        .set({ activeTenantId: tenantId })
        .where(eq(sessions.id, p.sessionId!));
    }
    const access = tenantId ? await membershipAccess(this.handle.db, p.userId!, tenantId) : null;
    const isAdminRole = access?.roleName === 'owner' || access?.roleName === 'admin';
    return {
      user: {
        id: p.userId,
        email: p.email,
        emailVerified: p.emailVerified,
        twoFactorEnabled: p.twoFactorEnabled,
      },
      companies: list.map((m) => ({
        id: m.tenantId,
        name: m.tenantName,
        slug: m.tenantSlug,
        role: m.roleName,
        status: m.status,
      })),
      activeCompanyId: access ? tenantId : null,
      role: access?.roleName ?? null,
      permissions: access?.permissions ?? [],
      /** Owners and admins must enable two-factor authentication before using a company. */
      mfaSetupRequired: Boolean(isAdminRole && !p.twoFactorEnabled),
    };
  }

  /** Creates a company and makes the caller its owner, all in one transaction. */
  @Post('tenants')
  @Authenticated()
  async create(@CurrentPrincipal() p: Principal, @Body() body: unknown) {
    const { name } = parse(createTenant, body);
    const tenantId = v7();
    const slug = slugify(name);

    await this.handle.db.transaction(async (tx) => {
      // Scope the transaction to the new company so the RLS policies accept its first rows.
      await tx.execute(sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`);
      const [owner] = await tx.select({ id: roles.id }).from(roles).where(eq(roles.name, 'owner'));
      await tx.insert(tenants).values({ id: tenantId, name, slug });
      await tx.insert(tenantSettings).values({ tenantId });
      await tx.insert(memberships).values({ tenantId, userId: p.userId!, roleId: owner!.id });
      await tx
        .update(sessions)
        .set({ activeTenantId: tenantId })
        .where(eq(sessions.id, p.sessionId!));
      await this.audit.record(tx, p, {
        tenantId,
        action: 'tenant.created',
        targetType: 'tenant',
        targetId: tenantId,
      });
    });
    this.metrics.identityEvents.inc({ event: 'tenant_created' });
    return { id: tenantId, name, slug, role: 'owner', mfaSetupRequired: !p.twoFactorEnabled };
  }

  /** Switches the active company for this session. Only companies the user belongs to are allowed. */
  @Post('session/tenant')
  @Authenticated()
  async switchActive(@CurrentPrincipal() p: Principal, @Body() body: unknown) {
    const { tenantId } = parse(switchTenant, body);
    const access = await membershipAccess(this.handle.db, p.userId!, tenantId);
    if (!access || access.status !== 'active') throw new ForbiddenException({ error: 'forbidden' });
    await this.handle.db
      .update(sessions)
      .set({ activeTenantId: tenantId })
      .where(eq(sessions.id, p.sessionId!));
    return { activeCompanyId: tenantId, role: access.roleName };
  }
}
