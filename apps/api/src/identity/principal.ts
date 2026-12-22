import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';

/** Who is calling, resolved from a verified session or API key. Never from the request body. */
export interface Principal {
  type: 'user' | 'api_key';
  /** Set for users, null for API keys. */
  userId: string | null;
  /** The company this request acts for. Null only on routes that run before a company is chosen. */
  tenantId: string | null;
  role: string | null;
  permissions: string[];
  apiKeyId: string | null;
  sessionId: string | null;
  email: string | null;
  emailVerified: boolean;
  twoFactorEnabled: boolean;
}

export const IS_PUBLIC = 'identity:public';
export const IS_AUTHENTICATED = 'identity:authenticated';
export const REQUIRED_PERMISSION = 'identity:permission';

/** No login needed (health, metrics). */
export const Public = () => SetMetadata(IS_PUBLIC, true);
/** A logged-in user is enough; no company needed yet (e.g. creating the first company). */
export const Authenticated = () => SetMetadata(IS_AUTHENTICATED, true);
/** A user with an active company and this permission, or an API key with this scope. */
export const RequirePermission = (permission: string) =>
  SetMetadata(REQUIRED_PERMISSION, permission);

export const CurrentPrincipal = createParamDecorator((_data: unknown, ctx: ExecutionContext) => {
  const req = ctx.switchToHttp().getRequest<{ principal?: Principal }>();
  if (!req.principal) throw new Error('principal missing: route is not behind AuthGuard');
  return req.principal;
});
