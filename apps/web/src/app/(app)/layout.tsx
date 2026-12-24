import { AppGate } from '@/components/gate/app-gate';
import { AppShell } from '@/components/shell/app-shell';

/** The signed-in company area: sidebar, company switcher and user menu around every page. */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppGate>
      <AppShell>{children}</AppShell>
    </AppGate>
  );
}
