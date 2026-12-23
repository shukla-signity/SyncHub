import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Me } from '@/lib/me';

let me: Me;
vi.mock('@/components/gate/app-gate', () => ({ useMe: () => me }));

const { RequirePermission } = await import('./require-permission');

const withPermissions = (permissions: string[]) => {
  me = { permissions } as Me;
};
afterEach(cleanup);

describe('RequirePermission', () => {
  it('renders the page when the permission is held', () => {
    withPermissions(['audit:read']);
    render(
      <RequirePermission permission="audit:read">
        <p>secret page</p>
      </RequirePermission>,
    );
    expect(screen.getByText('secret page')).toBeTruthy();
  });

  it('shows "no access" and never renders the page otherwise', () => {
    withPermissions(['members:read']);
    render(
      <RequirePermission permission="audit:read">
        <p>secret page</p>
      </RequirePermission>,
    );
    expect(screen.getByRole('alert').textContent).toContain("don't have access");
    expect(screen.queryByText('secret page')).toBeNull();
  });
});
