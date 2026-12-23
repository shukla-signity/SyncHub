import { AppGate } from '@/components/gate/app-gate';
import { SetupHeader } from '@/components/gate/setup-header';

/** The dashboard area. The full shell (sidebar, company switcher) comes with the dashboard pages. */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppGate>
      <SetupHeader />
      {children}
    </AppGate>
  );
}
