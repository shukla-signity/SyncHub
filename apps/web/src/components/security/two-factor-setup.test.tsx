import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Me } from '@/lib/me';

const replace = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }));

const enable = vi.fn();
const verifyTotp = vi.fn();
vi.mock('@/lib/auth-client', () => ({
  authClient: {
    twoFactor: {
      enable: (...a: unknown[]) => enable(...a),
      verifyTotp: (...a: unknown[]) => verifyTotp(...a),
    },
  },
}));

let me: Me;
vi.mock('@/components/gate/app-gate', () => ({ useMe: () => me }));

const { TwoFactorSetup } = await import('./two-factor-setup');

const URI = 'otpauth://totp/SyncHub:ada%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=SyncHub';

function setup() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TwoFactorSetup />
    </QueryClientProvider>,
  );
}

describe('TwoFactorSetup', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    me = {
      user: { id: 'u1', email: 'ada@example.com', emailVerified: true, twoFactorEnabled: false },
      companies: [{ id: 't1', name: 'Acme', slug: 'acme', role: 'owner', status: 'active' }],
      activeCompanyId: 't1',
      role: 'owner',
      permissions: [],
      mfaSetupRequired: true,
    };
  });

  it('walks password → QR + key → code → backup codes, and only continues once saved', async () => {
    enable.mockResolvedValue({
      data: { totpURI: URI, backupCodes: ['aaaa-1111', 'bbbb-2222'] },
      error: null,
    });
    verifyTotp.mockResolvedValueOnce({ data: null, error: { code: 'INVALID_CODE', status: 401 } });
    verifyTotp.mockResolvedValueOnce({ data: { token: 't' }, error: null });
    setup();

    expect(screen.getByText(/Owners and admins must use two-factor/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Confirm your password'), { target: { value: 'pw' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    await screen.findByTitle('QR code for your authenticator app');
    expect(enable).toHaveBeenCalledWith({ password: 'pw' });
    expect(screen.getByLabelText('Setup key').textContent).toBe('JBSW Y3DP EHPK 3PXP');
    expect(screen.queryByText('aaaa-1111')).toBeNull();

    fireEvent.change(screen.getByLabelText('Code from the app'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Turn on two-factor' }));
    await screen.findByText(/code is not right/);

    fireEvent.click(screen.getByRole('button', { name: 'Turn on two-factor' }));
    await screen.findByText('aaaa-1111');
    expect(verifyTotp).toHaveBeenLastCalledWith({ code: '123456' });

    const next = screen.getByRole('button', { name: 'Continue to SyncHub' }) as HTMLButtonElement;
    expect(next.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('I saved my backup codes somewhere safe'));
    expect(next.disabled).toBe(false);
    fireEvent.click(next);
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
  });

  it('shows a wrong password from the first step', async () => {
    enable.mockResolvedValue({ data: null, error: { code: 'INVALID_PASSWORD', status: 400 } });
    setup();
    fireEvent.change(screen.getByLabelText('Confirm your password'), { target: { value: 'nope' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByText('Wrong password.');
  });

  it('offers new backup codes when 2FA is already on', () => {
    me = { ...me, user: { ...me.user, twoFactorEnabled: true }, mfaSetupRequired: false };
    setup();
    expect(screen.getByText('Two-factor authentication is on')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create new backup codes' })).toBeTruthy();
  });
});
