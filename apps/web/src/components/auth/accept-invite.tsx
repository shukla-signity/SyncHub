'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormAlert } from '@/components/form-alert';
import { SignOutButton } from '@/components/gate/sign-out-button';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { api, ApiError, apiErrorMessage } from '@/lib/api';
import { authClient } from '@/lib/auth-client';
import { ME_QUERY_KEY } from '@/lib/me';
import { withNext } from '@/lib/search-params';

/** Sentences for the accept call's own errors; anything else falls back to the shared mapping. */
export function inviteErrorMessage(error: unknown, email?: string): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'invalid_invitation':
        return `This invitation cannot be used. It may have expired or been used already, or it was sent to another email address${email ? ` (you are signed in as ${email})` : ''}. Ask the person who invited you for a new one.`;
      case 'email_not_verified':
        return 'Verify your email address first, then open the invitation link again.';
      case 'already_a_member':
        return 'You are already a member of this company.';
    }
  }
  return apiErrorMessage(error);
}

/**
 * Public page: the invited person may not have an account yet. Signed out, it offers sign-in or
 * sign-up and comes back here afterwards (?next=). Signed in, it accepts with the session's email,
 * which the api checks against the invitation.
 */
export function AcceptInvite({ token }: { token: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const session = authClient.useSession();
  const here = `/invite/accept?token=${encodeURIComponent(token)}`;

  const accept = useMutation({
    mutationFn: () =>
      api<{ activeCompanyId: string; role: string }>('/v1/invitations/accept', {
        method: 'POST',
        body: { token },
      }),
    meta: { toast: false },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
      router.replace('/');
    },
  });

  if (!token) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Invitation link incomplete</CardTitle>
          <CardDescription>Open the link from the invitation email again.</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  if (session.isPending) {
    return (
      <Card role="status">
        <p className="text-sm text-muted-foreground">Checking your session…</p>
      </Card>
    );
  }

  const user = session.data?.user;
  if (!user) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>You have been invited to SyncHub</CardTitle>
          <CardDescription>
            Sign in or create an account with the email address the invitation was sent to.
          </CardDescription>
        </CardHeader>
        <div className="space-y-3">
          <Button asChild className="w-full">
            <Link href={withNext('/signup', here)}>Create an account</Link>
          </Button>
          <Button asChild variant="outline" className="w-full">
            <Link href={withNext('/login', here)}>I already have an account</Link>
          </Button>
        </div>
      </Card>
    );
  }

  const alreadyMember =
    accept.error instanceof ApiError && accept.error.code === 'already_a_member';

  return (
    <Card>
      <CardHeader>
        <CardTitle>Join the company</CardTitle>
        <CardDescription>
          You are signed in as <strong className="text-foreground">{user.email}</strong>.
        </CardDescription>
      </CardHeader>
      <div className="space-y-4">
        {accept.error ? (
          <FormAlert>{inviteErrorMessage(accept.error, user.email)}</FormAlert>
        ) : null}
        {alreadyMember ? (
          <Button asChild className="w-full">
            <Link href="/">Go to SyncHub</Link>
          </Button>
        ) : (
          <Button className="w-full" loading={accept.isPending} onClick={() => accept.mutate()}>
            Accept invitation
          </Button>
        )}
        <div className="text-center text-sm text-muted-foreground">
          Not you? <SignOutButton variant="link">Sign out</SignOutButton>
        </div>
      </div>
    </Card>
  );
}
