'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import { FormField } from '@/components/form-field';
import { useMe } from '@/components/gate/app-gate';
import { PageHeader } from '@/components/shell/require-permission';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { api } from '@/lib/api';
import { hasPermission } from '@/lib/me';
import {
  ASSIGNABLE_ROLES,
  canRemoveMember,
  INVITATIONS_QUERY_KEY,
  invitationsSchema,
  inviteSchema,
  MEMBERS_QUERY_KEY,
  membersSchema,
  ROLE_HINTS,
  roleLabel,
  type InviteValues,
  type Member,
} from '@/lib/team';

export function TeamPage() {
  const me = useMe();
  const canWrite = hasPermission(me, 'members:write');
  const members = useQuery({
    queryKey: MEMBERS_QUERY_KEY,
    queryFn: async ({ signal }) => membersSchema.parse(await api('/v1/members', { signal })),
  });
  const invitations = useQuery({
    queryKey: INVITATIONS_QUERY_KEY,
    queryFn: async ({ signal }) =>
      invitationsSchema.parse(await api('/v1/invitations', { signal })),
  });

  return (
    <>
      <PageHeader
        title="Team"
        description="People who can use this company, and pending invitations."
      />
      <div className="space-y-6">
        {canWrite ? <InviteForm /> : null}

        <section aria-labelledby="members-h">
          <h2 id="members-h" className="mb-2 text-sm font-semibold">
            Members
          </h2>
          <Card className="p-0">
            {members.isPending ? (
              <p className="p-4 text-sm text-muted-foreground">Loading…</p>
            ) : (
              <ul className="divide-y divide-border">
                {(members.data?.items ?? []).map((m) => (
                  <MemberRow key={m.userId} member={m} canWrite={canWrite} />
                ))}
              </ul>
            )}
          </Card>
        </section>

        <section aria-labelledby="invites-h">
          <h2 id="invites-h" className="mb-2 text-sm font-semibold">
            Pending invitations
          </h2>
          <Card className="p-0">
            {invitations.isPending ? (
              <p className="p-4 text-sm text-muted-foreground">Loading…</p>
            ) : (invitations.data?.items.length ?? 0) === 0 ? (
              <p className="p-4 text-sm text-muted-foreground">No pending invitations.</p>
            ) : (
              <ul className="divide-y divide-border">
                {invitations.data!.items.map((i) => (
                  <li
                    key={i.id}
                    className="flex flex-wrap items-center gap-x-4 gap-y-1 p-4 text-sm"
                  >
                    <span className="min-w-0 flex-1 truncate font-medium">{i.email}</span>
                    <span className="text-muted-foreground">{roleLabel(i.role)}</span>
                    <span className="text-xs text-muted-foreground">
                      Expires {new Date(i.expiresAt).toLocaleString()}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </section>
      </div>
    </>
  );
}

function MemberRow({ member, canWrite }: { member: Member; canWrite: boolean }) {
  const me = useMe();
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const remove = useMutation({
    mutationFn: () => api(`/v1/members/${encodeURIComponent(member.userId)}`, { method: 'DELETE' }),
    onSuccess: async () => {
      setConfirming(false);
      toast.success(`${member.name || member.email} was removed.`);
      await queryClient.invalidateQueries({ queryKey: MEMBERS_QUERY_KEY });
    },
    onError: () => setConfirming(false),
  });
  const isSelf = member.userId === me.user.id;

  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1 p-4 text-sm">
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">
          {member.name || member.email}
          {isSelf ? <span className="ml-2 text-xs text-muted-foreground">(you)</span> : null}
        </span>
        <span className="block truncate text-xs text-muted-foreground">{member.email}</span>
      </span>
      <span className="text-muted-foreground">{roleLabel(member.role)}</span>
      {canWrite && canRemoveMember(member, me) ? (
        <>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setConfirming(true)}
            aria-label={`Remove ${member.name || member.email}`}
          >
            Remove
          </Button>
          <ConfirmDialog
            open={confirming}
            onOpenChange={setConfirming}
            title={`Remove ${member.name || member.email}?`}
            description="They lose access to this company right away. They can be invited again later."
            confirmLabel="Remove"
            loading={remove.isPending}
            onConfirm={() => remove.mutate()}
          />
        </>
      ) : null}
    </li>
  );
}

function InviteForm() {
  const queryClient = useQueryClient();
  const {
    register,
    handleSubmit,
    reset,
    control,
    formState: { errors },
  } = useForm<InviteValues>({
    resolver: zodResolver(inviteSchema),
    defaultValues: { email: '', role: 'member' },
  });
  const role = useWatch({ control, name: 'role' });

  const invite = useMutation({
    mutationFn: (values: InviteValues) => api('/v1/invitations', { method: 'POST', body: values }),
    onSuccess: async (_data, values) => {
      toast.success(`Invitation sent to ${values.email}.`);
      reset({ email: '', role: values.role });
      await queryClient.invalidateQueries({ queryKey: INVITATIONS_QUERY_KEY });
    },
  });

  return (
    <Card>
      <h2 className="mb-4 text-sm font-semibold">Invite someone</h2>
      <form
        onSubmit={handleSubmit((v) => invite.mutate(v))}
        noValidate
        className="grid gap-4 sm:grid-cols-[1fr_auto_auto] sm:items-start"
      >
        <FormField
          label="Email"
          type="email"
          autoComplete="off"
          error={errors.email}
          {...register('email')}
        />
        <div className="space-y-1.5">
          <label htmlFor="invite-role" className="text-sm font-medium">
            Role
          </label>
          <select
            id="invite-role"
            className="flex h-10 w-full rounded-md border border-border bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary"
            {...register('role')}
          >
            {ASSIGNABLE_ROLES.map((r) => (
              <option key={r} value={r}>
                {roleLabel(r)}
              </option>
            ))}
          </select>
          <p className="text-xs text-muted-foreground">{ROLE_HINTS[role]}</p>
        </div>
        <Button type="submit" className="sm:mt-[1.625rem]" loading={invite.isPending}>
          Send invitation
        </Button>
      </form>
    </Card>
  );
}
