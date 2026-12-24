'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { FormField } from '@/components/form-field';
import { useMe } from '@/components/gate/app-gate';
import { PageHeader } from '@/components/shell/require-permission';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { api } from '@/lib/api';
import {
  API_KEY_SCOPES,
  API_KEYS_QUERY_KEY,
  apiKeysSchema,
  createdKeySchema,
  createKeySchema,
  keyStatus,
  SCOPE_LABELS,
  toCreateBody,
  type ApiKeyRow,
  type CreatedKey,
  type CreateKeyValues,
} from '@/lib/api-keys';
import { hasPermission } from '@/lib/me';

const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '—');

export function ApiKeysPage() {
  const me = useMe();
  const canWrite = hasPermission(me, 'apikeys:write');
  // The full key lives only here, in memory. It is never cached, stored or put in a URL.
  const [created, setCreated] = useState<CreatedKey | null>(null);
  const keys = useQuery({
    queryKey: API_KEYS_QUERY_KEY,
    queryFn: async ({ signal }) => apiKeysSchema.parse(await api('/v1/api-keys', { signal })),
  });

  return (
    <>
      <PageHeader
        title="API keys"
        description="Keys let your own scripts call the SyncHub API for this company."
      />
      <div className="space-y-6">
        {created ? <NewKeyNotice created={created} onDone={() => setCreated(null)} /> : null}
        {canWrite && !created ? <CreateKeyForm onCreated={setCreated} /> : null}

        <Card className="p-0">
          {keys.isPending ? (
            <p className="p-4 text-sm text-muted-foreground">Loading…</p>
          ) : (keys.data?.items.length ?? 0) === 0 ? (
            <p className="p-4 text-sm text-muted-foreground">No API keys yet.</p>
          ) : (
            <ul className="divide-y divide-border">
              {keys.data!.items.map((k) => (
                <KeyRow key={k.id} apiKey={k} canWrite={canWrite} />
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}

function KeyRow({ apiKey, canWrite }: { apiKey: ApiKeyRow; canWrite: boolean }) {
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const status = keyStatus(apiKey);
  const revoke = useMutation({
    mutationFn: () => api(`/v1/api-keys/${encodeURIComponent(apiKey.id)}`, { method: 'DELETE' }),
    onSuccess: async () => {
      setConfirming(false);
      toast.success(`“${apiKey.name}” was revoked.`);
      await queryClient.invalidateQueries({ queryKey: API_KEYS_QUERY_KEY });
    },
    onError: () => setConfirming(false),
  });

  return (
    <li className="flex flex-wrap items-start gap-x-4 gap-y-2 p-4 text-sm">
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{apiKey.name}</p>
        <p className="font-mono text-xs text-muted-foreground">{apiKey.prefix}…</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {apiKey.scopes.map((s) => SCOPE_LABELS[s as keyof typeof SCOPE_LABELS] ?? s).join(' · ')}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          Last used {fmt(apiKey.lastUsedAt)} · Expires {fmt(apiKey.expiresAt)}
        </p>
      </div>
      <span
        className={
          status === 'active'
            ? 'rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary'
            : 'rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground'
        }
      >
        {status === 'active' ? 'Active' : status === 'revoked' ? 'Revoked' : 'Expired'}
      </span>
      {canWrite && status === 'active' ? (
        <>
          <Button
            variant="outline"
            size="sm"
            aria-label={`Revoke ${apiKey.name}`}
            onClick={() => setConfirming(true)}
          >
            Revoke
          </Button>
          <ConfirmDialog
            open={confirming}
            onOpenChange={setConfirming}
            title={`Revoke “${apiKey.name}”?`}
            description="Anything using this key stops working immediately. This cannot be undone."
            confirmLabel="Revoke key"
            loading={revoke.isPending}
            onConfirm={() => revoke.mutate()}
          />
        </>
      ) : null}
    </li>
  );
}

function CreateKeyForm({ onCreated }: { onCreated: (key: CreatedKey) => void }) {
  const queryClient = useQueryClient();
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<CreateKeyValues>({
    resolver: zodResolver(createKeySchema),
    defaultValues: { name: '', scopes: ['data:read'], expiresInDays: '' },
  });

  const create = useMutation({
    mutationFn: async (values: CreateKeyValues) =>
      createdKeySchema.parse(
        await api('/v1/api-keys', { method: 'POST', body: toCreateBody(values) }),
      ),
    onSuccess: async (key) => {
      reset();
      onCreated(key);
      await queryClient.invalidateQueries({ queryKey: API_KEYS_QUERY_KEY });
    },
  });

  return (
    <Card>
      <h2 className="mb-4 text-sm font-semibold">Create a key</h2>
      <form onSubmit={handleSubmit((v) => create.mutate(v))} noValidate className="space-y-4">
        <FormField
          label="Name"
          hint="For example “Nightly report script”."
          error={errors.name}
          {...register('name')}
        />
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Permissions</legend>
          {API_KEY_SCOPES.map((s) => (
            <label key={s} className="flex items-center gap-2 text-sm">
              <input type="checkbox" value={s} {...register('scopes')} />
              {SCOPE_LABELS[s]} <span className="font-mono text-xs text-muted-foreground">{s}</span>
            </label>
          ))}
          {errors.scopes?.message ? (
            <p role="alert" className="text-xs text-destructive">
              {errors.scopes.message}
            </p>
          ) : null}
        </fieldset>
        <FormField
          label="Expires after (days)"
          inputMode="numeric"
          hint="Optional. Leave empty for a key that does not expire."
          error={errors.expiresInDays}
          {...register('expiresInDays')}
        />
        <Button type="submit" loading={create.isPending}>
          Create key
        </Button>
      </form>
    </Card>
  );
}

function NewKeyNotice({ created, onDone }: { created: CreatedKey; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <Card className="border-primary/40" role="status">
      <h2 className="font-semibold">Copy your new key now</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        This is the only time “{created.name}” is shown. We store only a fingerprint, so it cannot
        be shown again.
      </p>
      <div className="mt-4 flex items-center gap-2">
        <code
          aria-label="New API key"
          className="min-w-0 flex-1 overflow-x-auto rounded-md border border-border bg-muted px-3 py-2 font-mono text-sm"
        >
          {created.key}
        </code>
        <Button
          variant="outline"
          onClick={async () => {
            await navigator.clipboard.writeText(created.key);
            setCopied(true);
          }}
        >
          {copied ? (
            <Check aria-hidden className="size-4" />
          ) : (
            <Copy aria-hidden className="size-4" />
          )}
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      <div className="mt-4 flex justify-end">
        <Button onClick={onDone}>I have saved it</Button>
      </div>
    </Card>
  );
}
