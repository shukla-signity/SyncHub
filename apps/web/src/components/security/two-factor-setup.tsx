'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { QRCodeSVG } from 'qrcode.react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { FormAlert } from '@/components/form-alert';
import { FormField } from '@/components/form-field';
import { useMe } from '@/components/gate/app-gate';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { authClient } from '@/lib/auth-client';
import { authErrorMessage } from '@/lib/auth-errors';
import { ME_QUERY_KEY } from '@/lib/me';
import {
  passwordConfirmSchema,
  totpCodeSchema,
  type PasswordConfirmValues,
  type TotpCodeValues,
} from '@/lib/schemas';
import { groupSecret, parseTotpUri } from '@/lib/totp';
import { BackupCodes } from './backup-codes';

type Step =
  | { name: 'password' }
  | { name: 'scan'; totpURI: string; backupCodes: string[] }
  | { name: 'codes'; backupCodes: string[] };

/**
 * Turns on TOTP two-factor in three steps:
 * 1. confirm the password (Better Auth requires it) → a new secret and backup codes;
 * 2. scan the QR code and enter a code → 2FA is on only once a code checks out;
 * 3. show the backup codes once, and continue only after the user says they saved them.
 */
export function TwoFactorSetup() {
  const me = useMe();
  const [step, setStep] = useState<Step>({ name: 'password' });

  if (me.user.twoFactorEnabled && step.name === 'password') {
    return <TwoFactorEnabled />;
  }

  return (
    <Card>
      <CardHeader>
        <p className="text-xs font-medium text-muted-foreground">
          Step {step.name === 'password' ? 1 : step.name === 'scan' ? 2 : 3} of 3
        </p>
        <CardTitle>Set up two-factor authentication</CardTitle>
        <CardDescription>
          {me.mfaSetupRequired
            ? 'Owners and admins must use two-factor authentication. It keeps your company safe if your password leaks.'
            : 'Add a code from your phone to every sign-in.'}
        </CardDescription>
      </CardHeader>
      {step.name === 'password' ? (
        <PasswordStep
          onDone={(totpURI, backupCodes) => setStep({ name: 'scan', totpURI, backupCodes })}
        />
      ) : null}
      {step.name === 'scan' ? (
        <ScanStep
          totpURI={step.totpURI}
          onDone={() => setStep({ name: 'codes', backupCodes: step.backupCodes })}
          onRestart={() => setStep({ name: 'password' })}
        />
      ) : null}
      {step.name === 'codes' ? <CodesStep backupCodes={step.backupCodes} /> : null}
    </Card>
  );
}

function PasswordStep({ onDone }: { onDone: (totpURI: string, backupCodes: string[]) => void }) {
  const [error, setError] = useState('');
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<PasswordConfirmValues>({ resolver: zodResolver(passwordConfirmSchema) });

  const onSubmit = handleSubmit(async ({ password }) => {
    setError('');
    const { data, error: authError } = await authClient.twoFactor.enable({ password });
    if (authError || !data || !('totpURI' in data)) {
      setError(authErrorMessage(authError ?? { code: 'UNKNOWN' }));
      return;
    }
    onDone(data.totpURI, data.backupCodes);
  });

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      <p className="text-sm text-muted-foreground">
        You need an authenticator app, such as Google Authenticator, Microsoft Authenticator,
        1Password or Aegis.
      </p>
      <FormAlert>{error}</FormAlert>
      <FormField
        label="Confirm your password"
        type="password"
        autoComplete="current-password"
        autoFocus
        error={errors.password}
        {...register('password')}
      />
      <Button type="submit" className="w-full" loading={isSubmitting}>
        Continue
      </Button>
    </form>
  );
}

function ScanStep({
  totpURI,
  onDone,
  onRestart,
}: {
  totpURI: string;
  onDone: () => void;
  onRestart: () => void;
}) {
  const queryClient = useQueryClient();
  const parsed = parseTotpUri(totpURI);
  const [error, setError] = useState('');
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<TotpCodeValues>({ resolver: zodResolver(totpCodeSchema) });

  const onSubmit = handleSubmit(async ({ code }) => {
    setError('');
    const { error: authError } = await authClient.twoFactor.verifyTotp({ code });
    if (authError) {
      setError(authErrorMessage(authError));
      return;
    }
    // 2FA is on now; the gate should stop holding the user here once they continue.
    await queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY, refetchType: 'none' });
    onDone();
  });

  return (
    <div className="space-y-5">
      <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
        <li>Open your authenticator app and add a new account.</li>
        <li>Scan this QR code, or type the key below.</li>
        <li>Enter the 6-digit code the app shows.</li>
      </ol>
      <div className="flex justify-center rounded-md border border-border bg-white p-4">
        <QRCodeSVG
          value={totpURI}
          size={176}
          marginSize={0}
          title="QR code for your authenticator app"
        />
      </div>
      {parsed ? (
        <div className="space-y-1 text-center">
          <p className="text-xs text-muted-foreground">
            Setup key{parsed.account ? ` for ${parsed.account}` : ''}
          </p>
          <p className="font-mono text-sm tracking-wider select-all" aria-label="Setup key">
            {groupSecret(parsed.secret)}
          </p>
        </div>
      ) : null}
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        <FormAlert>{error}</FormAlert>
        <FormField
          label="Code from the app"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          error={errors.code}
          {...register('code')}
        />
        <Button type="submit" className="w-full" loading={isSubmitting}>
          Turn on two-factor
        </Button>
      </form>
      <Button type="button" variant="link" className="w-full" onClick={onRestart}>
        Start again with a new key
      </Button>
    </div>
  );
}

function CodesStep({ backupCodes }: { backupCodes: string[] }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [saved, setSaved] = useState(false);
  const [leaving, setLeaving] = useState(false);

  return (
    <div className="space-y-4">
      <FormAlert tone="info">
        Two-factor is on. Save these backup codes now: each one signs you in once if you lose your
        phone, and this is the only time we show them.
      </FormAlert>
      <BackupCodes codes={backupCodes} />
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="size-4"
          checked={saved}
          onChange={(e) => setSaved(e.target.checked)}
        />
        I saved my backup codes somewhere safe
      </label>
      <Button
        className="w-full"
        disabled={!saved}
        loading={leaving}
        onClick={async () => {
          setLeaving(true);
          await queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
          router.replace('/');
        }}
      >
        Continue to SyncHub
      </Button>
    </div>
  );
}

/** Already on: offer new backup codes (the old ones stop working). */
function TwoFactorEnabled() {
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState('');
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<PasswordConfirmValues>({ resolver: zodResolver(passwordConfirmSchema) });

  const onSubmit = handleSubmit(async ({ password }) => {
    setError('');
    const { data, error: authError } = await authClient.twoFactor.generateBackupCodes({ password });
    if (authError || !data) {
      setError(authErrorMessage(authError ?? { code: 'UNKNOWN' }));
      return;
    }
    reset();
    setCodes(data.backupCodes);
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Two-factor authentication is on</CardTitle>
        <CardDescription>
          Every sign-in asks for a code from your authenticator app.
        </CardDescription>
      </CardHeader>
      {codes ? (
        <div className="space-y-4">
          <FormAlert tone="info">
            Your new backup codes. The old ones no longer work. This is the only time we show these.
          </FormAlert>
          <BackupCodes codes={codes} />
        </div>
      ) : (
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Lost your backup codes, or used most of them? Create a new set.
          </p>
          <FormAlert>{error}</FormAlert>
          <FormField
            label="Confirm your password"
            type="password"
            autoComplete="current-password"
            error={errors.password}
            {...register('password')}
          />
          <Button type="submit" variant="outline" className="w-full" loading={isSubmitting}>
            Create new backup codes
          </Button>
        </form>
      )}
      <p className="mt-6 text-center text-sm">
        <Link href="/" className="text-primary hover:underline">
          Back to dashboard
        </Link>
      </p>
    </Card>
  );
}
