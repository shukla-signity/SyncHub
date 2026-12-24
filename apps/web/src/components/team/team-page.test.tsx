import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Me } from '@/lib/me';

let me: Me;
vi.mock('@/components/gate/app-gate', () => ({ useMe: () => me }));

const api = vi.fn();
vi.mock('@/lib/api', () => ({ api: (...a: unknown[]) => api(...a) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const { TeamPage } = await import('./team-page');

const members = {
  items: [
    { userId: 'u1', name: 'Ada', email: 'ada@example.com', role: 'owner', status: 'active' },
    { userId: 'u2', name: 'Bob', email: 'bob@example.com', role: 'member', status: 'active' },
    { userId: 'u3', name: 'Cy', email: 'cy@example.com', role: 'admin', status: 'active' },
  ],
};
const invitations = {
  items: [
    { id: 'i1', email: 'new@example.com', role: 'viewer', expiresAt: '2027-01-01T00:00:00Z' },
  ],
};

function setup() {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <TeamPage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  me = {
    user: { id: 'u1', email: 'ada@example.com', emailVerified: true },
    companies: [],
    activeCompanyId: 't1',
    role: 'owner',
    permissions: ['members:read', 'members:write'],
    mfaSetupRequired: false,
  };
  api.mockImplementation(async (path: string) => (path === '/v1/members' ? members : invitations));
});
afterEach(cleanup);

describe('TeamPage', () => {
  it('lists members and pending invitations', async () => {
    setup();
    expect(await screen.findByText('Bob')).toBeTruthy();
    expect(await screen.findByText('new@example.com')).toBeTruthy();
  });

  it('offers Remove for others but not for the owner or yourself', async () => {
    setup();
    await screen.findByText('Bob');
    expect(screen.getByRole('button', { name: 'Remove Bob' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove Cy' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove Ada' })).toBeNull();
    expect(screen.getAllByRole('button', { name: /^Remove / })).toHaveLength(2);
  });

  it('removes only after the confirmation', async () => {
    setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Bob' }));
    expect(api).not.toHaveBeenCalledWith('/v1/members/u2', expect.anything());
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(api).toHaveBeenCalledWith('/v1/members/u2', { method: 'DELETE' }));
  });

  it('sends an invitation with the chosen role', async () => {
    setup();
    await screen.findByText('Bob');
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'Z@Example.com' } });
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'viewer' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send invitation' }));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('/v1/invitations', {
        method: 'POST',
        body: { email: 'z@example.com', role: 'viewer' },
      }),
    );
  });

  it('hides the invite form and Remove without members:write', async () => {
    me = { ...me, permissions: ['members:read'] };
    setup();
    await screen.findByText('Bob');
    expect(screen.queryByRole('button', { name: 'Send invitation' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Remove / })).toBeNull();
  });
});
