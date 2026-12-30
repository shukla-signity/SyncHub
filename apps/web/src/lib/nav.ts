import { hasPermission, type Me } from './me';

export type NavItem = {
  href: string;
  label: string;
  /** Permission needed to see the item, or null for everyone in the company. */
  permission: string | null;
};

/** The company pages. The api enforces the same permissions; this only hides what would fail. */
export const NAV_ITEMS: readonly NavItem[] = [
  { href: '/', label: 'Dashboard', permission: null },
  { href: '/integrations', label: 'Integrations', permission: 'connections:read' },
  { href: '/team', label: 'Team', permission: 'members:read' },
  { href: '/settings/api-keys', label: 'API keys', permission: 'apikeys:read' },
  { href: '/settings/audit-log', label: 'Audit log', permission: 'audit:read' },
];

export function visibleNav(me: Me): NavItem[] {
  return NAV_ITEMS.filter((i) => i.permission === null || hasPermission(me, i.permission));
}

export function isActiveNav(href: string, pathname: string): boolean {
  return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
}
