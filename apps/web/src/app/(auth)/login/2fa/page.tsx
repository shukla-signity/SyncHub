import type { Metadata } from 'next';
import { TwoFactorForm } from '@/components/auth/two-factor-form';
import { nextParam, type SearchParams } from '@/lib/search-params';

export const metadata: Metadata = { title: 'Two-factor check · SyncHub' };

export default async function TwoFactorPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  return <TwoFactorForm next={nextParam(await searchParams)} />;
}
