'use client';

import { useMe } from '@/components/gate/app-gate';

export default function DashboardPage() {
  const me = useMe();
  const company = me.companies.find((c) => c.id === me.activeCompanyId);
  return (
    <main className="p-8">
      <h1 className="text-xl font-semibold">{company?.name ?? 'SyncHub'}</h1>
      <p className="text-sm text-muted-foreground">Signed in as {me.user.email}.</p>
    </main>
  );
}
