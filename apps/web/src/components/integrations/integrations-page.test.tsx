import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import { browser } from '@/lib/connections';
import type { Me } from '@/lib/me';

let me: Me;
vi.mock('@/components/gate/app-gate', () => ({ useMe: () => me }));

const replace = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }));

const api = vi.fn();
vi.mock('@/lib/api', async (original) => ({
  ...(await original<typeof import('@/lib/api')>()),
  api: (...a: unknown[]) => api(...a),
}));

const { IntegrationsPage } = await import('./integrations-page');

const assign = vi.spyOn(browser, 'assign').mockImplementation(() => undefined);

const providers = [
  { code: 'shopify', name: 'Shopify', available: true },
  { code: 'stripe', name: 'Stripe', available: false },
];
const store = {
  id: 'c1',
  provider: 'shopify',
  accountRef: 'my-shop.myshopify.com',
  status: 'active',
  errorCode: null,
  lastSyncedAt: null,
  createdAt: '2026-12-28T10:00:00.000Z',
  connectedAt: '2026-12-30T10:00:00.000Z',
};

function respond(items: unknown[] = [], start?: () => unknown) {
  api.mockImplementation(async (path: string) => {
    if (path === '/v1/connections') return { providers, items };
    return start ? start() : { url: 'https://my-shop.myshopify.com/admin/oauth/authorize?x=1' };
  });
}

function setup(props: { connected?: string; error?: string } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <IntegrationsPage {...props} />
    </QueryClientProvider>,
  );
}

async function submit(address: string) {
  fireEvent.click(await screen.findByRole('button', { name: 'Connect Shopify store' }));
  fireEvent.change(screen.getByLabelText('Shop address'), { target: { value: address } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue to Shopify' }));
}

beforeEach(() => {
  vi.clearAllMocks();
  me = {
    user: { id: 'u1', email: 'ada@example.com', emailVerified: true },
    companies: [],
    activeCompanyId: 't1',
    role: 'owner',
    permissions: ['connections:read', 'connections:write'],
    mfaSetupRequired: false,
  };
});
afterEach(cleanup);

describe('IntegrationsPage', () => {
  it('posts the shop address and sends the browser to the provider', async () => {
    respond();
    setup();
    await submit('  my-shop ');
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith(
        'https://my-shop.myshopify.com/admin/oauth/authorize?x=1',
      ),
    );
    expect(api).toHaveBeenCalledWith('/v1/connections/shopify/start', {
      method: 'POST',
      body: { accountRef: 'my-shop' },
    });
  });

  it('shows a refused address inside the form and stays on the page', async () => {
    respond([], () => {
      throw new ApiError(400, 'invalid_account');
    });
    setup();
    await submit('evil.com');
    expect((await screen.findByRole('alert')).textContent).toMatch(/shop address/);
    expect(assign).not.toHaveBeenCalled();
  });

  it.each(['javascript:alert(1)', 'http://my-shop.myshopify.com/x', 'not a url'])(
    'refuses to follow %s',
    async (url) => {
      respond([], () => ({ url }));
      setup();
      await submit('my-shop');
      expect(await screen.findByRole('alert')).toBeTruthy();
      expect(assign).not.toHaveBeenCalled();
    },
  );

  it('lists a connected store, and tools without a connector have no button', async () => {
    respond([store]);
    setup();
    expect(await screen.findByText('my-shop.myshopify.com')).toBeTruthy();
    expect(screen.getByText(/^Connected ·/)).toBeTruthy();
    expect(screen.getByText('Coming soon')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Stripe/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Reconnect/ })).toBeNull();
    expect(screen.queryByText(/syncing/i)).toBeNull();
  });

  it('shows when a store was last connected, not when it was first added', async () => {
    respond([store]);
    setup();
    const when = new Date(store.connectedAt).toLocaleString();
    expect(await screen.findByText(`Connected · Last connected ${when}`)).toBeTruthy();
  });

  it('shows the date it was added when it never finished connecting', async () => {
    respond([{ ...store, status: 'connecting', connectedAt: null }]);
    setup();
    const added = new Date(store.createdAt).toLocaleString();
    expect(await screen.findByText(`Not finished · Added ${added}`)).toBeTruthy();
  });

  it('reconnects a store that needs it, using its address', async () => {
    respond([{ ...store, status: 'needs_reauth' }]);
    setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Reconnect my-shop.myshopify.com' }));
    await waitFor(() => expect(assign).toHaveBeenCalled());
    expect(api).toHaveBeenCalledWith('/v1/connections/shopify/start', {
      method: 'POST',
      body: { accountRef: 'my-shop.myshopify.com' },
    });
  });

  it('is read-only without connections:write', async () => {
    me = { ...me, permissions: ['connections:read'] };
    respond([{ ...store, status: 'needs_reauth' }]);
    setup();
    await screen.findByText('my-shop.myshopify.com');
    expect(screen.queryByRole('button', { name: /connect/i })).toBeNull();
    expect(screen.getByText(/owner or admin/)).toBeTruthy();
  });

  it('confirms a connect only when the list really holds it, then cleans the address', async () => {
    respond([store]);
    setup({ connected: 'shopify' });
    expect(await screen.findByText('Shopify is connected.')).toBeTruthy();
    expect(replace).toHaveBeenCalledWith('/integrations');
  });

  it('does not claim success for a hand-typed address', async () => {
    respond([]);
    setup({ connected: 'shopify' });
    await screen.findByRole('button', { name: 'Connect Shopify store' });
    expect(screen.queryByText('Shopify is connected.')).toBeNull();
  });

  it('explains an error code from the callback', async () => {
    respond();
    setup({ error: 'access_denied' });
    expect((await screen.findByRole('alert')).textContent).toMatch(/cancel/i);
    expect(replace).toHaveBeenCalledWith('/integrations');
  });

  it('offers to try again when the list cannot be loaded', async () => {
    api.mockRejectedValueOnce(new ApiError(500, 'http_500'));
    setup();
    const retry = await screen.findByRole('button', { name: 'Try again' });
    respond([store]);
    fireEvent.click(retry);
    expect(await screen.findByText('my-shop.myshopify.com')).toBeTruthy();
  });
});
