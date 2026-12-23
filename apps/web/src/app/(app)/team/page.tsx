import type { Metadata } from 'next';
import { RequirePermission } from '@/components/shell/require-permission';
import { TeamPage } from '@/components/team/team-page';

export const metadata: Metadata = { title: 'Team · SyncHub' };

export default function Page() {
  return (
    <RequirePermission permission="members:read">
      <TeamPage />
    </RequirePermission>
  );
}
