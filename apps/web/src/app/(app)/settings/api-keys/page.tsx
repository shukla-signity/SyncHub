import type { Metadata } from 'next';
import { ApiKeysPage } from '@/components/api-keys/api-keys-page';
import { RequirePermission } from '@/components/shell/require-permission';

export const metadata: Metadata = { title: 'API keys · SyncHub' };

export default function Page() {
  return (
    <RequirePermission permission="apikeys:read">
      <ApiKeysPage />
    </RequirePermission>
  );
}
