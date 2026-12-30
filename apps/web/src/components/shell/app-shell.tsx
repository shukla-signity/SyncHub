'use client';

import { History, KeyRound, LayoutDashboard, Menu, Plug, Users, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { useMe } from '@/components/gate/app-gate';
import { Button } from '@/components/ui/button';
import { isActiveNav, visibleNav } from '@/lib/nav';
import { cn } from '@/lib/utils';
import { CompanySwitcher } from './company-switcher';
import { UserMenu } from './user-menu';

const ICONS: Record<
  string,
  React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>
> = {
  '/': LayoutDashboard,
  '/integrations': Plug,
  '/team': Users,
  '/settings/api-keys': KeyRound,
  '/settings/audit-log': History,
};

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const me = useMe();
  const pathname = usePathname();
  return (
    <div className="flex h-full flex-col gap-4 p-4">
      <span className="px-1 text-lg font-semibold tracking-tight">SyncHub</span>
      <CompanySwitcher />
      <nav aria-label="Main" className="flex-1">
        <ul className="space-y-1">
          {visibleNav(me).map((item) => {
            const Icon = ICONS[item.href] ?? LayoutDashboard;
            const active = isActiveNav(item.href, pathname);
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  onClick={onNavigate}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'flex items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-muted',
                    active && 'bg-muted font-medium',
                  )}
                >
                  <Icon aria-hidden className="size-4" />
                  {item.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      <UserMenu />
    </div>
  );
}

/** Sidebar on wide screens; a slide-down menu on narrow ones. */
export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  // The menu is open for the page it was opened on, so moving to another page closes it.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;
  const setOpen = (value: boolean) => setOpenOn(value ? pathname : null);

  return (
    <div className="min-h-screen md:flex">
      <aside className="hidden w-64 shrink-0 border-r border-border bg-background md:block">
        <div className="sticky top-0 h-screen">
          <Sidebar />
        </div>
      </aside>
      <div className="md:hidden">
        <div className="flex items-center justify-between border-b border-border bg-background px-4 py-3">
          <span className="font-semibold tracking-tight">SyncHub</span>
          <Button
            variant="ghost"
            size="icon"
            aria-label={open ? 'Close menu' : 'Open menu'}
            aria-expanded={open}
            aria-controls="mobile-menu"
            onClick={() => setOpen(!open)}
          >
            {open ? <X aria-hidden className="size-5" /> : <Menu aria-hidden className="size-5" />}
          </Button>
        </div>
        {open ? (
          <div id="mobile-menu" className="border-b border-border bg-background">
            <Sidebar onNavigate={() => setOpen(false)} />
          </div>
        ) : null}
      </div>
      <main className="min-w-0 flex-1 bg-muted/40 p-4 md:p-8">
        <div className="mx-auto max-w-4xl">{children}</div>
      </main>
    </div>
  );
}
