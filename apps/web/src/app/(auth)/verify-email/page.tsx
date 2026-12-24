import type { Metadata } from 'next';
import Link from 'next/link';
import { ResendVerification } from '@/components/auth/resend-verification';
import { VerifiedRedirect } from '@/components/auth/verified-redirect';
import { FormAlert } from '@/components/form-alert';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { authErrorMessage } from '@/lib/auth-errors';
import { nextParam, param, withNext, type SearchParams } from '@/lib/search-params';

export const metadata: Metadata = { title: 'Verify your email · SyncHub' };

/**
 * Two moments share this page:
 * - right after signup (`?email=`): "check your inbox", with a resend button;
 * - after the email link (`?status=done`, maybe with `error=`): Better Auth redirects here.
 */
export default async function VerifyEmailPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;
  const next = nextParam(params);
  const error = param(params, 'error');

  if (param(params, 'status') === 'done') {
    if (error) {
      return (
        <Card>
          <CardHeader>
            <CardTitle>We could not verify your email</CardTitle>
          </CardHeader>
          <div className="space-y-4">
            <FormAlert>{authErrorMessage({ code: error })}</FormAlert>
            <p className="text-sm text-muted-foreground">
              Sign in with your email and password and we will offer to send a new link.
            </p>
            <Link href={withNext('/login', next)} className="text-sm text-primary hover:underline">
              Go to sign in
            </Link>
          </div>
        </Card>
      );
    }
    return <VerifiedRedirect next={next} />;
  }

  const email = param(params, 'email');
  return (
    <Card>
      <CardHeader>
        <CardTitle>Check your inbox</CardTitle>
        <CardDescription>
          {email ? (
            <>
              We sent a verification link to <strong className="text-foreground">{email}</strong>.
            </>
          ) : (
            'We sent you a verification link.'
          )}{' '}
          Open it to finish creating your account.
        </CardDescription>
      </CardHeader>
      <div className="space-y-4">
        {email ? <ResendVerification email={email} next={next} /> : null}
        <p className="text-center text-sm text-muted-foreground">
          <Link href={withNext('/login', next)} className="text-primary hover:underline">
            Back to sign in
          </Link>
        </p>
      </div>
    </Card>
  );
}
