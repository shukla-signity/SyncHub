'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { FormAlert } from '@/components/form-alert';
import { FormField } from '@/components/form-field';
import { useMe } from '@/components/gate/app-gate';
import { PageHeader } from '@/components/shell/require-permission';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { api } from '@/lib/api';
import {
  browser,
  callbackMessage,
  CONNECTIONS_QUERY_KEY,
  connectionsSchema,
  connectSchema,
  needsReconnect,
  startErrorMessage,
  startSchema,
  statusLabel,
  type ConnectionRow,
  type ConnectValues,
  type ProviderRow,
} from '@/lib/connections';
import { hasPermission } from '@/lib/me';

/** What a person types to say which account to connect. */
const ACCOUNT_FIELDS: Record<string, { label: string; hint: string }> = {
  shopify: { label: 'Shop address', hint: 'For example my-shop or my-shop.myshopify.com.' },
};

/** `connected` and `error` come from the address the OAuth callback sent the browser to. */
export function IntegrationsPage({ connected, error }: { connected?: string; error?: string }) {
  const me = useMe();
  const canWrite = hasPermission(me, 'connections:write');
  const router = useRouter();
  // Kept from the first render, so the message survives cleaning the address.
  const [result] = useState({ connected, error });
  useEffect(() => {
    if (result.connected || result.error) router.replace('/integrations');
  }, [result, router]);

  const list = useQuery({
    queryKey: CONNECTIONS_QUERY_KEY,
    queryFn: async ({ signal }) =>
      connectionsSchema.parse(await api('/v1/connections', { signal })),
  });

  // Success is only shown when the list agrees: anyone can type ?connected= into the address.
  const connectedName = list.data?.items.some(
    (c) => c.provider === result.connected && c.status === 'active',
  )
    ? list.data.providers.find((p) => p.code === result.connected)?.name
    : undefined;

  return (
    <>
      <PageHeader title="Integrations" description="Connect the tools your company uses." />
      <div className="space-y-4">
        {result.error ? <FormAlert>{callbackMessage(result.error)}</FormAlert> : null}
        {connectedName ? <FormAlert tone="info">{connectedName} is connected.</FormAlert> : null}
        {canWrite ? null : (
          <p className="text-sm text-muted-foreground">
            To connect a tool, ask an owner or admin of this company.
          </p>
        )}

        {list.isPending ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : list.data ? (
          list.data.providers
            .toSorted((a, b) => Number(b.available) - Number(a.available))
            .map((p) => (
              <ProviderCard
                key={p.code}
                provider={p}
                connections={list.data.items.filter((c) => c.provider === p.code)}
                canWrite={canWrite}
              />
            ))
        ) : (
          <Card className="space-y-3">
            <p className="text-sm text-muted-foreground">Your connections could not be loaded.</p>
            <Button variant="outline" onClick={() => void list.refetch()}>
              Try again
            </Button>
          </Card>
        )}
      </div>
    </>
  );
}

/** Asks the api for the approval address and leaves for it. */
function useConnect(provider: string) {
  const start = useMutation({
    mutationFn: async (accountRef: string) => {
      const res = await api(`/v1/connections/${encodeURIComponent(provider)}/start`, {
        method: 'POST',
        body: { accountRef },
      });
      browser.assign(startSchema.parse(res).url);
    },
    // Shown in the card instead of a toast.
    meta: { toast: false },
  });

  // Coming back with the browser's Back button can restore the page mid-"loading".
  const { reset } = start;
  useEffect(() => {
    const restore = (e: PageTransitionEvent) => {
      if (e.persisted) reset();
    };
    window.addEventListener('pageshow', restore);
    return () => window.removeEventListener('pageshow', restore);
  }, [reset]);

  return {
    connect: start.mutate,
    /** Still true after success, while the browser is on its way out. */
    leaving: start.isPending || start.isSuccess,
    errorMessage: start.error ? startErrorMessage(start.error) : null,
  };
}

function ProviderCard({
  provider,
  connections,
  canWrite,
}: {
  provider: ProviderRow;
  connections: ConnectionRow[];
  canWrite: boolean;
}) {
  const [adding, setAdding] = useState(false);
  const reconnect = useConnect(provider.code);
  const canConnect = canWrite && provider.available;

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-semibold">{provider.name}</h2>
        {!provider.available ? (
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
            Coming soon
          </span>
        ) : canConnect && !adding ? (
          <Button size="sm" onClick={() => setAdding(true)}>
            Connect {provider.name} store
          </Button>
        ) : null}
      </div>

      {connections.length > 0 ? (
        <ul className="divide-y divide-border">
          {connections.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2 text-sm">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{c.accountRef}</p>
                <p className="text-xs text-muted-foreground">
                  {statusLabel(c.status)} ·{' '}
                  {c.connectedAt
                    ? `Last connected ${new Date(c.connectedAt).toLocaleString()}`
                    : `Added ${new Date(c.createdAt).toLocaleString()}`}
                </p>
              </div>
              {canConnect && needsReconnect(c.status) ? (
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={`Reconnect ${c.accountRef}`}
                  loading={reconnect.leaving}
                  onClick={() => reconnect.connect(c.accountRef)}
                >
                  Reconnect
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <FormAlert>{reconnect.errorMessage}</FormAlert>

      {canConnect && adding ? (
        <ConnectForm provider={provider} onCancel={() => setAdding(false)} />
      ) : null}
    </Card>
  );
}

function ConnectForm({ provider, onCancel }: { provider: ProviderRow; onCancel: () => void }) {
  const { connect, leaving, errorMessage } = useConnect(provider.code);
  const field = ACCOUNT_FIELDS[provider.code] ?? { label: 'Account', hint: '' };
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<ConnectValues>({
    resolver: zodResolver(connectSchema),
    defaultValues: { accountRef: '' },
  });

  return (
    <form
      onSubmit={handleSubmit((v) => connect(v.accountRef))}
      noValidate
      className="space-y-4 border-t border-border pt-4"
    >
      <FormAlert>{errorMessage}</FormAlert>
      <FormField
        label={field.label}
        hint={field.hint}
        autoComplete="off"
        autoFocus
        error={errors.accountRef}
        {...register('accountRef')}
      />
      <div className="flex gap-2">
        <Button type="submit" loading={leaving}>
          Continue to {provider.name}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
