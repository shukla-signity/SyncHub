'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { FormAlert } from '@/components/form-alert';
import { FormField } from '@/components/form-field';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { authClient } from '@/lib/auth-client';
import { authErrorMessage } from '@/lib/auth-errors';
import { signInSchema, type SignInValues } from '@/lib/schemas';
import { withNext } from '@/lib/search-params';
import { ResendVerification } from './resend-verification';

const NOTICES: Record<string, string> = {
  'password-reset': 'Your password was changed. Sign in with the new one.',
  'signed-out': 'You are signed out.',
  'session-expired': 'Your session ended. Please sign in again.',
};

export function LoginForm({ next, notice }: { next: string; notice?: string }) {
  const router = useRouter();
  const [error, setError] = useState('');
  const [unverifiedEmail, setUnverifiedEmail] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<SignInValues>({ resolver: zodResolver(signInSchema) });

  const onSubmit = handleSubmit(async (values) => {
    setError('');
    setUnverifiedEmail(null);
    const { data, error: authError } = await authClient.signIn.email({
      email: values.email,
      password: values.password,
    });
    if (authError) {
      if (authError.code === 'EMAIL_NOT_VERIFIED') setUnverifiedEmail(values.email);
      setError(authErrorMessage(authError));
      return;
    }
    // Users with 2FA get no session yet, only a short-lived 2FA cookie; the code is checked next.
    if (data && 'twoFactorRedirect' in data && data.twoFactorRedirect) {
      router.push(withNext('/login/2fa', next));
      return;
    }
    router.replace(next);
    router.refresh();
  });

  const noticeText = notice ? NOTICES[notice] : undefined;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Sign in</CardTitle>
        <CardDescription>Welcome back to SyncHub.</CardDescription>
      </CardHeader>
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {noticeText && !error ? <FormAlert tone="info">{noticeText}</FormAlert> : null}
        <FormAlert>{error}</FormAlert>
        {unverifiedEmail ? <ResendVerification email={unverifiedEmail} next={next} /> : null}
        <FormField
          label="Email"
          type="email"
          autoComplete="email"
          error={errors.email}
          {...register('email')}
        />
        <FormField
          label="Password"
          type="password"
          autoComplete="current-password"
          error={errors.password}
          {...register('password')}
        />
        <div className="flex justify-end">
          <Link href="/forgot-password" className="text-sm text-primary hover:underline">
            Forgot your password?
          </Link>
        </div>
        <Button type="submit" className="w-full" loading={isSubmitting}>
          Sign in
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-muted-foreground">
        New to SyncHub?{' '}
        <Link href={withNext('/signup', next)} className="text-primary hover:underline">
          Create an account
        </Link>
      </p>
    </Card>
  );
}
