import type { Metadata } from 'next';
import { LoginForm } from '@/components/auth/login-form';
import { nextParam, param, type SearchParams } from '@/lib/search-params';

export const metadata: Metadata = { title: 'Sign in · SyncHub' };

export default async function LoginPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  return <LoginForm next={nextParam(params)} notice={param(params, 'notice')} />;
}
