import { z } from 'zod';

export const auditItemSchema = z.object({
  id: z.string(),
  action: z.string(),
  actorType: z.enum(['user', 'api_key', 'system']),
  actorUserId: z.string().nullable(),
  targetType: z.string().nullable(),
  targetId: z.string().nullable(),
  createdAt: z.string(),
});
export const auditListSchema = z.object({ items: z.array(auditItemSchema) });
export type AuditItem = z.infer<typeof auditItemSchema>;

/** What each action the api writes means, as the end of "<who> …". Unknown actions show raw. */
const ACTION_TEXT: Record<string, string> = {
  'tenant.created': 'created the company',
  'apikey.created': 'created an API key',
  'apikey.revoked': 'revoked an API key',
  'member.invited': 'invited a team member',
  'member.joined': 'joined the company',
  'member.removed': 'removed a team member',
};

export const FORMER_MEMBER = 'Former member';

/** The audit log holds only the actor's id, so names come from the current member list. */
export function actorLabel(item: AuditItem, names: ReadonlyMap<string, string>): string {
  if (item.actorType === 'api_key') return 'An API key';
  if (item.actorType === 'system') return 'SyncHub';
  return (item.actorUserId && names.get(item.actorUserId)) || FORMER_MEMBER;
}

export function describeAudit(item: AuditItem, names: ReadonlyMap<string, string>): string {
  const what = ACTION_TEXT[item.action] ?? `did "${item.action}"`;
  return `${actorLabel(item, names)} ${what}`;
}

export const AUDIT_QUERY_KEY = ['audit-logs'] as const;
/** The api returns at most 100 events and has no paging yet. */
export const AUDIT_LIMIT = 100;
