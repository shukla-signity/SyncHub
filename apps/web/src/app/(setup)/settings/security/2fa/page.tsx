import type { Metadata } from 'next';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

export const metadata: Metadata = { title: 'Two-factor authentication · SyncHub' };

// Placeholder: the setup flow (QR code, verify, backup codes) is the next slice.
export default function TwoFactorSetupPage() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Set up two-factor authentication</CardTitle>
        <CardDescription>
          Owners and admins must enable it before using the company.
        </CardDescription>
      </CardHeader>
    </Card>
  );
}
