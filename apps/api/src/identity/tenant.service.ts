import { Inject, Injectable } from '@nestjs/common';
import { type DbHandle, type Tx, withTenant } from '@synchub/db';
import { DB } from './tokens';
import type { Principal } from './principal';

/** The only way route handlers touch tenant data: always inside a transaction scoped to the caller's tenant. */
@Injectable()
export class TenantService {
  constructor(@Inject(DB) private readonly handle: DbHandle) {}

  run<T>(principal: Principal, fn: (tx: Tx) => Promise<T>): Promise<T> {
    if (!principal.tenantId) throw new Error('run() needs a principal with an active tenant');
    return withTenant(this.handle.db, principal.tenantId, fn);
  }
}
