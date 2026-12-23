'use client';

import { useQuery } from '@tanstack/react-query';
import { PageHeader } from '@/components/shell/require-permission';
import { Card } from '@/components/ui/card';
import { api } from '@/lib/api';
import { AUDIT_LIMIT, AUDIT_QUERY_KEY, auditListSchema, describeAudit } from '@/lib/audit';
import { MEMBERS_QUERY_KEY, membersSchema } from '@/lib/team';

export function AuditLogPage() {
  const log = useQuery({
    queryKey: AUDIT_QUERY_KEY,
    queryFn: async ({ signal }) =>
      auditListSchema.parse(await api(`/v1/audit-logs?limit=${AUDIT_LIMIT}`, { signal })),
  });
  // Actors are stored as ids; the member list turns them into names.
  const members = useQuery({
    queryKey: MEMBERS_QUERY_KEY,
    queryFn: async ({ signal }) => membersSchema.parse(await api('/v1/members', { signal })),
  });
  const names = new Map((members.data?.items ?? []).map((m) => [m.userId, m.name || m.email]));

  return (
    <>
      <PageHeader
        title="Audit log"
        description={`The latest ${AUDIT_LIMIT} security-relevant actions in this company.`}
      />
      <Card className="p-0">
        {log.isPending || members.isPending ? (
          <p className="p-4 text-sm text-muted-foreground">Loading…</p>
        ) : (log.data?.items.length ?? 0) === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">Nothing has been recorded yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {log.data!.items.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 p-4 text-sm">
                <span className="min-w-0 flex-1">{describeAudit(item, names)}</span>
                <time dateTime={item.createdAt} className="text-xs text-muted-foreground">
                  {new Date(item.createdAt).toLocaleString()}
                </time>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
