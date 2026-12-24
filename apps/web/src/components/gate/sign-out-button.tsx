'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button, type ButtonProps } from '@/components/ui/button';
import { authClient } from '@/lib/auth-client';

/** Ends the session, drops every cached query, and does a full load of the sign-in page. */
export function SignOutButton(props: ButtonProps) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="ghost"
      size="sm"
      loading={busy}
      onClick={async () => {
        setBusy(true);
        await authClient.signOut();
        queryClient.clear();
        window.location.assign('/login?notice=signed-out');
      }}
      {...props}
    >
      {props.children ?? 'Sign out'}
    </Button>
  );
}
