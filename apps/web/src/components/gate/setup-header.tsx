'use client';

import { useMe } from './app-gate';
import { SignOutButton } from './sign-out-button';

export function SetupHeader() {
  const me = useMe();
  return (
    <header className="flex items-center justify-between border-b border-border bg-background px-6 py-3">
      <span className="font-semibold tracking-tight">SyncHub</span>
      <div className="flex items-center gap-3 text-sm text-muted-foreground">
        <span>{me.user.email}</span>
        <SignOutButton />
      </div>
    </header>
  );
}
