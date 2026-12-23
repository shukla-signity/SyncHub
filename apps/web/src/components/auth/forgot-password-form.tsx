'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import Link from 'next/link';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { FormAlert } from '@/components/form-alert';
import { FormField } from '@/components/form-field';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { authClient } from '@/lib/auth-client';
import { authErrorMessage } from '@/lib/auth-errors';
import { forgotPasswordSchema } from '@/lib/schemas';

type Values = z.infer<typeof forgotPasswordSchema>;

export function ForgotPasswordForm() {
  const [error, setError] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<Values>({ resolver: zodResolver(forgotPasswordSchema) });

  const onSubmit = handleSubmit(async ({ email }) => {
    setError('');
    // The link in the email goes to /api/auth/reset-password/<token>, which redirects to
    // /reset-password?token=… (or ?error=INVALID_TOKEN).
    const { error: authError } = await authClient.requestPasswordReset({
      email,
      redirectTo: '/reset-password',
    });
    if (authError) {
      setError(authErrorMessage(authError));
      return;
    }
    setSentTo(email);
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Reset your password</CardTitle>
        <CardDescription>
          {sentTo
            ? 'Check your inbox.'
            : 'Enter your email and we will send you a link to choose a new password.'}
        </CardDescription>
      </CardHeader>
      {sentTo ? (
        // Same message whether or not the account exists, so this page cannot be used to find
        // out who has an account.
        <FormAlert tone="info">
          If an account exists for <strong>{sentTo}</strong>, a reset link is on its way. It is
          valid for 1 hour.
        </FormAlert>
      ) : (
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          <FormAlert>{error}</FormAlert>
          <FormField
            label="Email"
            type="email"
            autoComplete="email"
            error={errors.email}
            {...register('email')}
          />
          <Button type="submit" className="w-full" loading={isSubmitting}>
            Send reset link
          </Button>
        </form>
      )}
      <p className="mt-6 text-center text-sm text-muted-foreground">
        <Link href="/login" className="text-primary hover:underline">
          Back to sign in
        </Link>
      </p>
    </Card>
  );
}
