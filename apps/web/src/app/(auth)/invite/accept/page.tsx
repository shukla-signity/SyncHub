import type { Metadata } from 'next';
import { AcceptInvite } from '@/components/auth/accept-invite';
import { param, type SearchParams } from '@/lib/search-params';

export const metadata: Metadata = {
  title: 'Join a company · SyncHub',
  // The URL carries the invitation token: keep it out of the Referer header entirely.
  referrer: 'no-referrer',
};

export default async function AcceptInvitePage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  return <AcceptInvite token={param(await searchParams, 'token') ?? ''} />;
}
