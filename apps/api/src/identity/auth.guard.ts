import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  eq,
  type DbHandle,
  apiKeyByPrefix,
  membershipAccess,
  withTenant,
  apiKeys,
} from '@synchub/db';

import type { FastifyRequest } from 'fastify';
import { METRICS, type ApiMetrics } from '../metrics/metrics';
import type { Auth } from './auth';
import { toWebHeaders } from './fastify-auth-route';
import { parseApiKey, secretMatches } from './api-key-secret';
import { IS_AUTHENTICATED, IS_PUBLIC, type Principal, REQUIRED_PERMISSION } from './principal';
import { AUTH, DB } from './tokens';

type Req = FastifyRequest & { principal?: Principal };

const ADMIN_ROLES = new Set(['owner', 'admin']);
const LAST_USED_REFRESH_MS = 60_000;

/**
 * Global default-deny guard. Every route must declare @Public, @Authenticated or @RequirePermission.
 * The tenant comes only from the verified session (or API key), never from the request.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(AUTH) private readonly auth: Auth,
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(METRICS) private readonly metrics: ApiMetrics,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const permission = this.reflector.getAllAndOverride<string | undefined>(
      REQUIRED_PERMISSION,
      targets,
    );
    const authenticated = this.reflector.getAllAndOverride<boolean>(IS_AUTHENTICATED, targets);
    if (!permission && !authenticated)
      throw this.deny('undeclared_route', new ForbiddenException({ error: 'forbidden' }));

    const req = ctx.switchToHttp().getRequest<Req>();
    const bearer = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? '')?.[1];

    if (bearer) {
      if (!permission)
        throw this.deny(
          'api_key_not_allowed',
          new UnauthorizedException({ error: 'unauthorized' }),
        );
      req.principal = await this.fromApiKey(bearer, permission);
    } else {
      req.principal = await this.fromSession(req, permission);
    }
    return true;
  }

  private async fromApiKey(raw: string, permission: string): Promise<Principal> {
    const parsed = parseApiKey(raw);
    const unauthorized = () =>
      this.deny('bad_api_key', new UnauthorizedException({ error: 'unauthorized' }));
    if (!parsed) throw unauthorized();

    const row = await apiKeyByPrefix(this.handle.db, parsed.prefix);
    if (!row || !secretMatches(parsed.secret, row.keyHash)) throw unauthorized();
    const now = Date.now();
    if (row.revokedAt || (row.expiresAt && row.expiresAt.getTime() <= now)) throw unauthorized();
    if (!row.scopes.includes(permission))
      throw this.deny('missing_scope', new ForbiddenException({ error: 'forbidden' }));

    // Refresh last_used_at at most once a minute to keep writes cheap.
    await withTenant(this.handle.db, row.tenantId, async (tx) => {
      const [current] = await tx
        .select({ at: apiKeys.lastUsedAt })
        .from(apiKeys)
        .where(eq(apiKeys.id, row.id));
      if (!current?.at || now - current.at.getTime() > LAST_USED_REFRESH_MS) {
        await tx
          .update(apiKeys)
          .set({ lastUsedAt: new Date(now) })
          .where(eq(apiKeys.id, row.id));
      }
    });

    return {
      type: 'api_key',
      userId: null,
      tenantId: row.tenantId,
      role: null,
      permissions: row.scopes,
      apiKeyId: row.id,
      sessionId: null,
      email: null,
      emailVerified: false,
      twoFactorEnabled: false,
    };
  }

  private async fromSession(req: Req, permission: string | undefined): Promise<Principal> {
    const session = await this.auth.api.getSession({ headers: toWebHeaders(req.headers, req.ip) });
    if (!session)
      throw this.deny('no_session', new UnauthorizedException({ error: 'unauthorized' }));

    const user = session.user as typeof session.user & { twoFactorEnabled?: boolean | null };
    const activeTenantId =
      (session.session as { activeTenantId?: string | null }).activeTenantId ?? null;
    const base: Principal = {
      type: 'user',
      userId: user.id,
      tenantId: activeTenantId,
      role: null,
      permissions: [],
      apiKeyId: null,
      sessionId: session.session.id,
      email: user.email,
      emailVerified: user.emailVerified,
      twoFactorEnabled: Boolean(user.twoFactorEnabled),
    };
    if (!permission) return base; // @Authenticated: no company needed

    if (!activeTenantId)
      throw this.deny('no_active_tenant', new ForbiddenException({ error: 'no_active_tenant' }));
    const access = await membershipAccess(this.handle.db, user.id, activeTenantId);
    if (!access || access.status !== 'active') {
      throw this.deny('not_a_member', new ForbiddenException({ error: 'forbidden' }));
    }
    // Owners and admins must use two-factor authentication before doing anything in a company.
    if (ADMIN_ROLES.has(access.roleName) && !base.twoFactorEnabled) {
      throw this.deny('mfa_required', new ForbiddenException({ error: 'mfa_required' }));
    }
    if (!access.permissions.includes(permission)) {
      throw this.deny('missing_permission', new ForbiddenException({ error: 'forbidden' }));
    }
    return { ...base, role: access.roleName, permissions: access.permissions };
  }

  private deny<E extends Error>(reason: string, error: E): E {
    this.metrics.authDenied.inc({ reason });
    return error;
  }
}
