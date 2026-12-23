'use client';

import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { toast, Toaster } from 'sonner';
import { ApiError, apiErrorMessage } from '@/lib/api';

/** One toast per failed call, except when the api wrapper already redirected (401, mfa_required). */
function toastError(error: unknown) {
  if (error instanceof ApiError && error.handled) return;
  toast.error(apiErrorMessage(error));
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        queryCache: new QueryCache({ onError: toastError }),
        // A mutation that shows its own error in the page sets meta: { toast: false }.
        mutationCache: new MutationCache({
          onError: (error, _vars, _ctx, mutation) => {
            if (mutation.meta?.toast !== false) toastError(error);
          },
        }),
        defaultOptions: {
          queries: { retry: false, refetchOnWindowFocus: false, staleTime: 30_000 },
        },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      {children}
      <Toaster richColors position="top-right" />
    </QueryClientProvider>
  );
}
