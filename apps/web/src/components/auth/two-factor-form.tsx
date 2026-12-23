'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { FormAlert } from '@/components/form-alert';
import { FormField } from '@/components/form-field';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { authClient } from '@/lib/auth-client';
import { authErrorMessage, type AuthError } from '@/lib/auth-errors';
import { backupCodeSchema, totpSchema } from '@/lib/schemas';
import { withNext } from '@/lib/search-params';

type Mode = 'totp' | 'backup';

export function TwoFactorForm({ next }: { next: string }) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>('totp');
  const [error, setError] = useState('');

  async function finish(authError: AuthError) {
    if (authError) {
      // The 2FA cookie from the password step lasts a few minutes; after that, start over.
      if (authError.code === 'INVALID_TWO_FACTOR_COOKIE') {
        router.replace(withNext('/login', next));
        return;
      }
      setError(authErrorMessage(authError));
      return;
    }
    router.replace(next);
    router.refresh();
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Two-factor check</CardTitle>
        <CardDescription>
          {mode === 'totp'
            ? 'Enter the 6-digit code from your authenticator app.'
            : 'Enter one of the backup codes you saved when you set up two-factor. Each code works once.'}
        </CardDescription>
      </CardHeader>
      <div className="space-y-4">
        <FormAlert>{error}</FormAlert>
        {mode === 'totp' ? (
          <TotpForm
            onSubmit={async (v) => {
              setError('');
              const { error: e } = await authClient.twoFactor.verifyTotp(v);
              await finish(e);
            }}
          />
        ) : (
          <BackupForm
            onSubmit={async (v) => {
              setError('');
              const { error: e } = await authClient.twoFactor.verifyBackupCode(v);
              await finish(e);
            }}
          />
        )}
        <Button
          type="button"
          variant="link"
          className="w-full"
          onClick={() => {
            setError('');
            setMode(mode === 'totp' ? 'backup' : 'totp');
          }}
        >
          {mode === 'totp' ? 'Use a backup code instead' : 'Use my authenticator app'}
        </Button>
      </div>
      <p className="mt-4 text-center text-sm text-muted-foreground">
        <Link href={withNext('/login', next)} className="text-primary hover:underline">
          Back to sign in
        </Link>
      </p>
    </Card>
  );
}

function TotpForm({ onSubmit }: { onSubmit: (v: z.infer<typeof totpSchema>) => Promise<void> }) {
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<z.infer<typeof totpSchema>>({
    resolver: zodResolver(totpSchema),
    defaultValues: { code: '', trustDevice: false },
  });
  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
      <FormField
        label="Authentication code"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        autoFocus
        error={errors.code}
        {...register('code')}
      />
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" className="size-4" {...register('trustDevice')} />
        Trust this device for 30 days
      </label>
      <Button type="submit" className="w-full" loading={isSubmitting}>
        Verify
      </Button>
    </form>
  );
}

function BackupForm({
  onSubmit,
}: {
  onSubmit: (v: z.infer<typeof backupCodeSchema>) => Promise<void>;
}) {
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<z.infer<typeof backupCodeSchema>>({ resolver: zodResolver(backupCodeSchema) });
  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
      <FormField
        label="Backup code"
        autoComplete="off"
        autoFocus
        error={errors.code}
        {...register('code')}
      />
      <Button type="submit" className="w-full" loading={isSubmitting}>
        Verify
      </Button>
    </form>
  );
}
