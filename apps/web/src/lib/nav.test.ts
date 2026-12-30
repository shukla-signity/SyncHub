import { describe, expect, it } from 'vitest';
import type { Me } from './me';
import { isActiveNav, visibleNav } from './nav';

const base: Me = {
  user: { id: 'u1', email: 'a@example.com', emailVerified: true },
  companies: [],
  activeCompanyId: 't1',
  role: null,
  permissions: [],
  mfaSetupRequired: false,
};
const labels = (permissions: string[]) => visibleNav({ ...base, permissions }).map((i) => i.label);

describe('visibleNav', () => {
  it('shows only the dashboard when nothing is granted', () => {
    expect(labels([])).toEqual(['Dashboard']);
  });

  it('shows a page only with its own permission', () => {
    expect(labels(['members:read'])).toEqual(['Dashboard', 'Team']);
    expect(labels(['apikeys:read'])).toEqual(['Dashboard', 'API keys']);
    expect(labels(['audit:read'])).toEqual(['Dashboard', 'Audit log']);
  });

  it('write permissions alone do not reveal a page', () => {
    expect(labels(['members:write', 'apikeys:write'])).toEqual(['Dashboard']);
  });

  it('owner and admin see everything, viewer sees integrations and the team', () => {
    expect(labels(['members:read', 'connections:read', 'apikeys:read', 'audit:read'])).toHaveLength(
      5,
    );
    expect(labels(['members:read', 'connections:read', 'data:read'])).toEqual([
      'Dashboard',
      'Integrations',
      'Team',
    ]);
  });
});

describe('isActiveNav', () => {
  it('matches the dashboard exactly and other pages by prefix', () => {
    expect(isActiveNav('/', '/')).toBe(true);
    expect(isActiveNav('/', '/team')).toBe(false);
    expect(isActiveNav('/team', '/team')).toBe(true);
    expect(isActiveNav('/team', '/team/x')).toBe(true);
    expect(isActiveNav('/team', '/teams')).toBe(false);
  });
});
