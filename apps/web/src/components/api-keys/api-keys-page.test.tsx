import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Me } from '@/lib/me';

let me: Me;
vi.mock('@/components/gate/app-gate', () => ({ useMe: () => me }));

const api = vi.fn();
vi.mock('@/lib/api', () => ({ api: (...a: unknown[]) => api(...a) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const { ApiKeysPage } = await import('./api-keys-page');

const listed = {
  items: [
    {
      id: 'k1',
      name: 'Old script',
      prefix: 'sh_old1',
      scopes: ['data:read'],
      lastUsedAt: null,
      expiresAt: null,
      revokedAt: null,
      createdAt: '2026-12-01T00:00:00.000Z',
    },
  ],
};

function setup(queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  render(
    <QueryClientProvider client={queryClient}>
      <ApiKeysPage />
    </QueryClientProvider>,
  );
  return queryClient;
}

beforeEach(() => {
  vi.clearAllMocks();
  me = {
    user: { id: 'u1', email: 'ada@example.com', emailVerified: true },
    companies: [],
    activeCompanyId: 't1',
    role: 'owner',
    permissions: ['apikeys:read', 'apikeys:write'],
    mfaSetupRequired: false,
  };
  Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
});
afterEach(cleanup);

describe('ApiKeysPage', () => {
  it('shows the new key once, never caches it, and hides it when dismissed', async () => {
    api.mockImplementation(async (path: string, opts?: { method?: string }) => {
      if (opts?.method === 'POST') {
        return {
          id: 'k2',
          name: 'CI',
          prefix: 'sh_new2',
          scopes: ['data:read'],
          expiresAt: null,
          key: 'sh_new2_SECRETVALUE',
        };
      }
      return listed;
    });
    const queryClient = setup();
    await screen.findByText('Old script');

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'CI' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create key' }));

    expect((await screen.findByLabelText('New API key')).textContent).toBe('sh_new2_SECRETVALUE');
    expect(screen.getByText(/only time/)).toBeTruthy();
    // The secret is never put in the query cache.
    expect(
      JSON.stringify(
        queryClient
          .getQueryCache()
          .getAll()
          .map((q) => q.state.data),
      ),
    ).not.toContain('SECRETVALUE');
    // The body sent has no expiry when the box is empty.
    expect(api).toHaveBeenCalledWith('/v1/api-keys', {
      method: 'POST',
      body: { name: 'CI', scopes: ['data:read'] },
    });

    fireEvent.click(screen.getByRole('button', { name: /Copy/ }));
    await waitFor(() =>
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith('sh_new2_SECRETVALUE'),
    );

    fireEvent.click(screen.getByRole('button', { name: 'I have saved it' }));
    await waitFor(() => expect(screen.queryByText(/SECRETVALUE/)).toBeNull());
  });

  it('asks before revoking and calls DELETE only after confirming', async () => {
    api.mockResolvedValue(listed);
    setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke Old script' }));

    expect(await screen.findByText(/stops working immediately/)).toBeTruthy();
    expect(api).not.toHaveBeenCalledWith('/v1/api-keys/k1', expect.anything());

    api.mockResolvedValue({ revoked: true });
    fireEvent.click(screen.getByRole('button', { name: 'Revoke key' }));
    await waitFor(() => expect(api).toHaveBeenCalledWith('/v1/api-keys/k1', { method: 'DELETE' }));
  });

  it('is read-only without apikeys:write', async () => {
    me = { ...me, permissions: ['apikeys:read'] };
    api.mockResolvedValue(listed);
    setup();
    await screen.findByText('Old script');
    expect(screen.queryByRole('button', { name: 'Create key' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Revoke/ })).toBeNull();
  });
});
