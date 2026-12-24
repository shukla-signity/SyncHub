'use client';

import { Plug } from 'lucide-react';
import { useMe } from '@/components/gate/app-gate';
import { PageHeader } from '@/components/shell/require-permission';
import { Card } from '@/components/ui/card';
import { roleLabel } from '@/lib/team';

export default function DashboardPage() {
  const me = useMe();
  const company = me.companies.find((c) => c.id === me.activeCompanyId);
  return (
    <>
      <PageHeader
        title={company?.name ?? 'SyncHub'}
        description={`Signed in as ${me.user.email}${me.role ? ` · ${roleLabel(me.role)}` : ''}`}
      />
      <Card className="text-center">
        <Plug aria-hidden className="mx-auto size-8 text-muted-foreground" />
        <h2 className="mt-3 font-semibold">Connect your first tool</h2>
        <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
          Shopify, Stripe, HubSpot, Google Sheets and Zendesk connections are coming next. Until
          then you can set up your team and API keys.
        </p>
      </Card>
    </>
  );
}
