'use client';

import { Plug } from 'lucide-react';
import Link from 'next/link';
import { useMe } from '@/components/gate/app-gate';
import { PageHeader } from '@/components/shell/require-permission';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { hasPermission } from '@/lib/me';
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
        {hasPermission(me, 'connections:write') ? (
          <>
            <h2 className="mt-3 font-semibold">Connect your first tool</h2>
            <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
              Start with your Shopify store. More tools are on the way.
            </p>
            <Button asChild className="mt-4">
              <Link href="/integrations">Go to Integrations</Link>
            </Button>
          </>
        ) : (
          <>
            <h2 className="mt-3 font-semibold">Your company&apos;s tools</h2>
            <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
              Owners and admins connect tools for this company.
            </p>
          </>
        )}
      </Card>
    </>
  );
}
