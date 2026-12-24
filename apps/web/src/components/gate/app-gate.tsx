'use client';

import { useQuery } from '@tanstack/react-query';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { decideRoute, ME_QUERY_KEY, meSchema, type Me } from '@/lib/me';

const MeContext = createContext<Me | null>(null);

/** The signed-in user, their companies and permissions. Only inside <AppGate>. */
export function useMe(): Me {
  const me = useContext(MeContext);
  if (!me) throw new Error('useMe() must be used inside <AppGate>');
  return me;
}

export function useMeQuery() {
  return useQuery({
    queryKey: ME_QUERY_KEY,
    queryFn: async ({ signal }) => meSchema.parse(await api('/v1/me', { signal })),
  });
}

/**
 * Wraps every signed-in page. It loads /v1/me and sends the user to the setup step they still
 * need (create a company, choose one, enable 2FA). Children render only once the user may be on
 * this page, so no half-working screen flashes. A 401 is handled by the api wrapper (→ sign in).
 */
export function AppGate({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { data: me, isError, refetch } = useMeQuery();
  const target = me ? decideRoute(me, pathname) : null;

  useEffect(() => {
    if (target) router.replace(target);
  }, [target, router]);

  if (isError) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 p-8 text-center">
        <p className="text-sm text-muted-foreground">We could not load your account.</p>
        <Button variant="outline" onClick={() => refetch()}>
          Try again
        </Button>
      </div>
    );
  }

  if (!me || target) {
    return (
      <div className="flex min-h-screen items-center justify-center" role="status">
        <span
          aria-hidden
          className="size-6 animate-spin rounded-full border-2 border-primary border-t-transparent"
        />
        <span className="sr-only">Loading…</span>
      </div>
    );
  }

  return <MeContext.Provider value={me}>{children}</MeContext.Provider>;
}
