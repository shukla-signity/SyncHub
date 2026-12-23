import { AppGate } from '@/components/gate/app-gate';
import { SetupHeader } from '@/components/gate/setup-header';

/** Signed-in steps that come before the dashboard: create or choose a company, enable 2FA. */
export default function SetupLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppGate>
      <div className="min-h-screen bg-muted">
        <SetupHeader />
        <main className="mx-auto w-full max-w-md px-4 py-12">{children}</main>
      </div>
    </AppGate>
  );
}
