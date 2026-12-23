import type { Metadata } from 'next';
import { AuditLogPage } from '@/components/audit/audit-log-page';
import { RequirePermission } from '@/components/shell/require-permission';

export const metadata: Metadata = { title: 'Audit log · SyncHub' };

export default function Page() {
  return (
    <RequirePermission permission="audit:read">
      <AuditLogPage />
    </RequirePermission>
  );
}
