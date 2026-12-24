import type { Metadata } from 'next';
import { TwoFactorSetup } from '@/components/security/two-factor-setup';

export const metadata: Metadata = { title: 'Two-factor authentication · SyncHub' };

export default function TwoFactorSetupPage() {
  return <TwoFactorSetup />;
}
