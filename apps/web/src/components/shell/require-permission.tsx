'use client';

import { Lock } from 'lucide-react';
import Link from 'next/link';
import { useMe } from '@/components/gate/app-gate';
import { hasPermission } from '@/lib/me';

/** Shown instead of a page the user's role cannot open (for example by typing the URL). */
export function NoAccess() {
  return (
    <div role="alert" className="mx-auto max-w-md py-16 text-center">
      <Lock aria-hidden className="mx-auto size-8 text-muted-foreground" />
      <h1 className="mt-4 text-lg font-semibold">You don&apos;t have access to this page</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Your role in this company does not include it. Ask an owner or admin if you need it.
      </p>
      <Link href="/" className="mt-4 inline-block text-sm text-primary hover:underline">
        Back to the dashboard
      </Link>
    </div>
  );
}

export function RequirePermission({
  permission,
  children,
}: {
  permission: string;
  children: React.ReactNode;
}) {
  const me = useMe();
  return hasPermission(me, permission) ? <>{children}</> : <NoAccess />;
}

export function PageHeader({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        {description ? <p className="mt-1 text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {action}
    </div>
  );
}
