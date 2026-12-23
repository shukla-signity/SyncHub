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
import { PASSWORD_MIN, signUpSchema, type SignUpValues } from '@/lib/schemas';
import { withNext } from '@/lib/search-params';
import { verifyCallbackUrl } from '@/lib/verify-callback';

export function SignUpForm({ next }: { next: string }) {
  const router = useRouter();
  const [error, setError] = useState('');
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<SignUpValues>({ resolver: zodResolver(signUpSchema) });

  const onSubmit = handleSubmit(async (values) => {
    setError('');
    const { error: authError } = await authClient.signUp.email({
      name: values.name,
      email: values.email,
      password: values.password,
      callbackURL: verifyCallbackUrl(next),
    });
    if (authError) {
      setError(authErrorMessage(authError));
      return;
    }
    // Email verification is required, so there is no session yet: the link in the email signs in.
    const params = new URLSearchParams({ email: values.email });
    if (next !== '/') params.set('next', next);
    router.push(`/verify-email?${params.toString()}`);
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Create your account</CardTitle>
        <CardDescription>You can create or join a company in the next step.</CardDescription>
      </CardHeader>
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        <FormAlert>{error}</FormAlert>
        <FormField label="Name" autoComplete="name" error={errors.name} {...register('name')} />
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
          autoComplete="new-password"
          hint={`At least ${PASSWORD_MIN} characters. A short sentence is easy to remember.`}
          error={errors.password}
          {...register('password')}
        />
        <FormField
          label="Confirm password"
          type="password"
          autoComplete="new-password"
          error={errors.confirm}
          {...register('confirm')}
        />
        <Button type="submit" className="w-full" loading={isSubmitting}>
          Create account
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-muted-foreground">
        Already have an account?{' '}
        <Link href={withNext('/login', next)} className="text-primary hover:underline">
          Sign in
        </Link>
      </p>
    </Card>
  );
}
