'use client';

import { Building2, Check, ChevronsUpDown, Plus } from 'lucide-react';
import Link from 'next/link';
import { DropdownMenu } from 'radix-ui';
import { useMe } from '@/components/gate/app-gate';
import { useSwitchCompany } from '@/components/gate/select-company';
import { ONBOARDING_PATH } from '@/lib/me';
import { roleLabel } from '@/lib/team';

const itemClass =
  'flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm outline-none data-[disabled]:opacity-50 data-[highlighted]:bg-muted';

export function CompanySwitcher() {
  const me = useMe();
  const switchCompany = useSwitchCompany();
  const current = me.companies.find((c) => c.id === me.activeCompanyId);

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        aria-label="Switch company"
        className="flex w-full items-center gap-2 rounded-md border border-border bg-background px-3 py-2 text-left text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary"
      >
        <Building2 aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{current?.name ?? 'Choose a company'}</span>
          {current ? (
            <span className="block text-xs text-muted-foreground">{roleLabel(current.role)}</span>
          ) : null}
        </span>
        <ChevronsUpDown aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={4}
          className="z-50 min-w-60 rounded-md border border-border bg-background p-1 shadow-md"
        >
          {me.companies.map((c) => {
            const usable = c.status === 'active';
            return (
              <DropdownMenu.Item
                key={c.id}
                disabled={!usable || switchCompany.isPending}
                onSelect={() => {
                  if (c.id !== me.activeCompanyId) switchCompany.mutate(c.id);
                }}
                className={itemClass}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{c.name}</span>
                  <span className="block text-xs text-muted-foreground">
                    {usable ? roleLabel(c.role) : 'Access suspended'}
                  </span>
                </span>
                {c.id === me.activeCompanyId ? (
                  <Check aria-label="Current company" className="size-4" />
                ) : null}
              </DropdownMenu.Item>
            );
          })}
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          <DropdownMenu.Item asChild className={itemClass}>
            <Link href={ONBOARDING_PATH}>
              <Plus aria-hidden className="size-4" />
              Create a new company
            </Link>
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
