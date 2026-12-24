'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { authClient } from '@/lib/auth-client';
import { authErrorMessage } from '@/lib/auth-errors';
import { verifyCallbackUrl } from '@/lib/verify-callback';

/** Sends the verification email again. The api allows 3 sends per 15 minutes per IP. */
export function ResendVerification({ email, next }: { email: string; next: string }) {
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  async function resend() {
    setSending(true);
    const { error } = await authClient.sendVerificationEmail({
      email,
      callbackURL: verifyCallbackUrl(next),
    });
    setSending(false);
    if (error) {
      toast.error(authErrorMessage(error));
      return;
    }
    setSent(true);
    toast.success('We sent a new verification link.');
  }

  return (
    <Button
      type="button"
      variant="outline"
      className="w-full"
      loading={sending}
      disabled={sent}
      onClick={resend}
    >
      {sent ? 'Link sent. Check your inbox' : 'Send the verification link again'}
    </Button>
  );
}
