import { createHash, randomBytes } from 'node:crypto';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import {
  and,
  eq,
  gt,
  isNull,
  type DbHandle,
  invitationByHash,
  invitations,
  memberships,
  roles,
  sessions,
  users,
  withTenant,
} from '@synchub/db';
import { z } from '@synchub/config';

import { AuditService } from '../audit/audit.service';
import { API_CONFIG, type ApiConfig } from '../config';
import {
  Authenticated,
  CurrentPrincipal,
  type Principal,
  RequirePermission,
} from '../identity/principal';
import { MAILER, DB } from '../identity/tokens';
import type { Mailer } from '../identity/mailer';
import { TenantService } from '../identity/tenant.service';
import { parse } from '../identity/validation';
import { METRICS, type ApiMetrics } from '../metrics/metrics';

const invite = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  role: z.enum(['admin', 'member', 'viewer']),
});
const accept = z.object({ token: z.string().min(20).max(200) });
const uuid = z.string().uuid();

const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');

@Controller('v1')
export class MembersController {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    @Inject(MAILER) private readonly mailer: Mailer,
    @Inject(METRICS) private readonly metrics: ApiMetrics,
    private readonly tenants: TenantService,
    private readonly audit: AuditService,
  ) {}

  @Get('members')
  @RequirePermission('members:read')
  async list(@CurrentPrincipal() p: Principal) {
    const rows = await this.tenants.run(p, (tx) =>
      tx
        .select({
          userId: users.id,
          name: users.name,
          email: users.email,
          role: roles.name,
          status: memberships.status,
        })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .innerJoin(roles, eq(roles.id, memberships.roleId)),
    );
    return { items: rows };
  }

  @Delete('members/:userId')
  @RequirePermission('members:write')
  async remove(@CurrentPrincipal() p: Principal, @Param('userId') userId: string) {
    if (!uuid.safeParse(userId).success) throw new NotFoundException();
    await this.tenants.run(p, async (tx) => {
      const [row] = await tx
        .select({ id: memberships.id, role: roles.name })
        .from(memberships)
        .innerJoin(roles, eq(roles.id, memberships.roleId))
        .where(eq(memberships.userId, userId));
      if (!row) throw new NotFoundException();
      if (row.role === 'owner') throw new ForbiddenException({ error: 'cannot_remove_owner' });
      await tx.delete(memberships).where(eq(memberships.id, row.id));
      await this.audit.record(tx, p, {
        tenantId: p.tenantId!,
        action: 'member.removed',
        targetType: 'user',
        targetId: userId,
      });
    });
    // Drop their active selection so the removal takes effect on their next request.
    await this.handle.db
      .update(sessions)
      .set({ activeTenantId: null })
      .where(and(eq(sessions.userId, userId), eq(sessions.activeTenantId, p.tenantId!)));
    return { removed: true };
  }

  @Get('invitations')
  @RequirePermission('members:read')
  async pending(@CurrentPrincipal() p: Principal) {
    const rows = await this.tenants.run(p, (tx) =>
      tx
        .select({
          id: invitations.id,
          email: invitations.email,
          role: roles.name,
          expiresAt: invitations.expiresAt,
        })
        .from(invitations)
        .innerJoin(roles, eq(roles.id, invitations.roleId))
        .where(and(isNull(invitations.acceptedAt), gt(invitations.expiresAt, new Date()))),
    );
    return { items: rows };
  }

  @Post('invitations')
  @RequirePermission('members:write')
  async invite(@CurrentPrincipal() p: Principal, @Body() body: unknown) {
    const { email, role } = parse(invite, body);
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + this.config.INVITE_TTL_HOURS * 3_600_000);

    const created = await this.tenants.run(p, async (tx) => {
      const [r] = await tx.select({ id: roles.id }).from(roles).where(eq(roles.name, role));
      const [row] = await tx
        .insert(invitations)
        .values({
          tenantId: p.tenantId!,
          email,
          roleId: r!.id,
          tokenHash: hashToken(token),
          expiresAt,
        })
        .returning({ id: invitations.id });
      await this.audit.record(tx, p, {
        tenantId: p.tenantId!,
        action: 'member.invited',
        targetType: 'invitation',
        targetId: row!.id,
        metadata: { role },
      });
      return row!;
    });

    await this.mailer.send({
      to: email,
      subject: 'You are invited to SyncHub',
      text: `You have been invited to join a company on SyncHub as ${role}.\n\nAccept the invitation (valid ${this.config.INVITE_TTL_HOURS} hours):\n${this.config.WEB_ORIGIN}/invite/accept?token=${token}\n`,
    });
    this.metrics.identityEvents.inc({ event: 'member_invited' });
    return { id: created.id, email, role, expiresAt };
  }

  /** The signed-in user (with a verified email matching the invite) joins the inviting company. */
  @Post('invitations/accept')
  @Authenticated()
  async acceptInvite(@CurrentPrincipal() p: Principal, @Body() body: unknown) {
    const { token } = parse(accept, body);
    const inv = await invitationByHash(this.handle.db, hashToken(token));
    // One generic answer for unknown, expired, used or someone else's invitation.
    if (
      !inv ||
      inv.acceptedAt ||
      inv.expiresAt.getTime() <= Date.now() ||
      inv.email.toLowerCase() !== p.email!.toLowerCase()
    ) {
      throw new BadRequestException({ error: 'invalid_invitation' });
    }
    if (!p.emailVerified) throw new ForbiddenException({ error: 'email_not_verified' });

    await withTenant(this.handle.db, inv.tenantId, async (tx) => {
      const existing = await tx
        .select({ id: memberships.id })
        .from(memberships)
        .where(eq(memberships.userId, p.userId!));
      if (existing.length > 0) throw new ConflictException({ error: 'already_a_member' });
      await tx
        .insert(memberships)
        .values({ tenantId: inv.tenantId, userId: p.userId!, roleId: inv.roleId });
      await tx
        .update(invitations)
        .set({ acceptedAt: new Date() })
        .where(eq(invitations.id, inv.id));
      await this.audit.record(tx, p, {
        tenantId: inv.tenantId,
        action: 'member.joined',
        targetType: 'user',
        targetId: p.userId!,
        metadata: { role: inv.roleName },
      });
    });
    await this.handle.db
      .update(sessions)
      .set({ activeTenantId: inv.tenantId })
      .where(eq(sessions.id, p.sessionId!));
    this.metrics.identityEvents.inc({ event: 'invite_accepted' });
    return { activeCompanyId: inv.tenantId, role: inv.roleName };
  }
}
