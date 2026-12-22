import { Injectable } from '@nestjs/common';
import { auditLogs, type Tx } from '@synchub/db';
import type { Principal } from '../identity/principal';

export interface AuditEntry {
  tenantId: string;
  action: string;
  targetType?: string;
  targetId?: string;
  /** Never put secrets, tokens or passwords here. */
  metadata?: Record<string, unknown>;
}

/** Append-only audit trail. Written inside the same transaction as the change it records. */
@Injectable()
export class AuditService {
  async record(tx: Tx, actor: Principal, entry: AuditEntry): Promise<void> {
    await tx.insert(auditLogs).values({
      tenantId: entry.tenantId,
      actorUserId: actor.userId,
      actorType: actor.type,
      action: entry.action,
      targetType: entry.targetType ?? null,
      targetId: entry.targetId ?? null,
      metadata: entry.metadata ?? {},
    });
  }
}
