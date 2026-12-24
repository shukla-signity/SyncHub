'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

/** The verification link also signed the user in, so continue to where they were going. */
export function VerifiedRedirect({ next }: { next: string }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setTimeout(() => router.replace(next), 1500);
    return () => clearTimeout(timer);
  }, [next, router]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Email verified</CardTitle>
        <CardDescription>Thanks. Taking you to SyncHub…</CardDescription>
      </CardHeader>
      <Button className="w-full" onClick={() => router.replace(next)}>
        Continue
      </Button>
    </Card>
  );
}
