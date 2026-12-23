import type { Metadata } from 'next';
import { SignUpForm } from '@/components/auth/signup-form';
import { nextParam, type SearchParams } from '@/lib/search-params';

export const metadata: Metadata = { title: 'Create an account · SyncHub' };

export default async function SignUpPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  return <SignUpForm next={nextParam(await searchParams)} />;
}
