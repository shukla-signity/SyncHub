import type { Metadata } from 'next';
import Link from 'next/link';
import { ResetPasswordForm } from '@/components/auth/reset-password-form';
import { FormAlert } from '@/components/form-alert';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { authErrorMessage } from '@/lib/auth-errors';
import { param, type SearchParams } from '@/lib/search-params';

export const metadata: Metadata = { title: 'Choose a new password · SyncHub' };

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;
  const token = param(params, 'token');
  const error = param(params, 'error');

  if (error || !token) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>This link does not work</CardTitle>
        </CardHeader>
        <div className="space-y-4">
          <FormAlert>{authErrorMessage({ code: error ?? 'INVALID_TOKEN' })}</FormAlert>
          <Link href="/forgot-password" className="text-sm text-primary hover:underline">
            Ask for a new reset link
          </Link>
        </div>
      </Card>
    );
  }
  return <ResetPasswordForm token={token} />;
}
