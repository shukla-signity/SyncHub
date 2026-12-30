import type { Metadata } from 'next';
import { IntegrationsPage } from '@/components/integrations/integrations-page';
import { RequirePermission } from '@/components/shell/require-permission';
import { param, type SearchParams } from '@/lib/search-params';

export const metadata: Metadata = { title: 'Integrations · SyncHub' };

export default async function Page({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  return (
    <RequirePermission permission="connections:read">
      <IntegrationsPage connected={param(params, 'connected')} error={param(params, 'error')} />
    </RequirePermission>
  );
}
