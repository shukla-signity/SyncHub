'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Building2, Check } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { api } from '@/lib/api';
import { ME_QUERY_KEY, ONBOARDING_PATH } from '@/lib/me';
import { useMe } from './app-gate';

/** Sets the session's active company. The api only accepts companies the user is active in. */
export function useSwitchCompany() {
  const router = useRouter();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (tenantId: string) =>
      api<{ activeCompanyId: string }>('/v1/session/tenant', {
        method: 'POST',
        body: { tenantId },
      }),
    onSuccess: async () => {
      // Every cached answer belonged to the previous company.
      queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== ME_QUERY_KEY[0] });
      await queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
      router.replace('/');
    },
  });
}

export function SelectCompany() {
  const me = useMe();
  const switchCompany = useSwitchCompany();

  return (
    <Card>
      <CardHeader>
        <CardTitle>Choose a company</CardTitle>
        <CardDescription>You belong to more than one. You can switch at any time.</CardDescription>
      </CardHeader>
      <ul className="space-y-2">
        {me.companies.map((c) => {
          const usable = c.status === 'active';
          const current = c.id === me.activeCompanyId;
          return (
            <li key={c.id}>
              <button
                type="button"
                disabled={!usable || switchCompany.isPending}
                onClick={() => switchCompany.mutate(c.id)}
                className="flex w-full items-center gap-3 rounded-md border border-border bg-background px-4 py-3 text-left hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Building2 aria-hidden className="size-5 text-muted-foreground" />
                <span className="flex-1">
                  <span className="block text-sm font-medium">{c.name}</span>
                  <span className="block text-xs text-muted-foreground capitalize">
                    {usable ? c.role : `${c.role} · access suspended`}
                  </span>
                </span>
                {current ? <Check aria-label="Current company" className="size-4" /> : null}
                {switchCompany.isPending && switchCompany.variables === c.id ? (
                  <span className="sr-only">Switching…</span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
      <p className="mt-6 text-center text-sm">
        <Link href={ONBOARDING_PATH} className="text-primary hover:underline">
          Create a new company
        </Link>
      </p>
    </Card>
  );
}
