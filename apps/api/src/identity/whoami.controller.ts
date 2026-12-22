import { Controller, Get } from '@nestjs/common';
import { CurrentPrincipal, type Principal, RequirePermission } from './principal';

/** Works with a browser session or an API key (scope data:read). Handy to check credentials. */
@Controller('v1')
export class WhoAmIController {
  @Get('whoami')
  @RequirePermission('data:read')
  whoami(@CurrentPrincipal() p: Principal) {
    return {
      type: p.type,
      tenantId: p.tenantId,
      role: p.role,
      scopes: p.type === 'api_key' ? p.permissions : undefined,
    };
  }
}
