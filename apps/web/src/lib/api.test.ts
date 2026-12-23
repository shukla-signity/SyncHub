import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, apiErrorMessage, MFA_SETUP_PATH, setNavigate } from './api';

function respond(status: number, body?: unknown) {
  // A new Response per call: a body can only be read once.
  return vi.fn().mockImplementation(
    async () =>
      new Response(body === undefined ? null : JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
  );
}

describe('api', () => {
  const navigate = vi.fn();

  beforeEach(() => {
    setNavigate(navigate);
    window.history.replaceState(null, '', '/team?tab=invites');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    navigate.mockReset();
  });

  it('sends same-origin credentials and JSON, and returns the body', async () => {
    const fetchMock = respond(200, { ok: true });
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      api('/v1/invitations', { method: 'POST', body: { email: 'a@b.c' } }),
    ).resolves.toEqual({
      ok: true,
    });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/v1/invitations');
    expect(init).toMatchObject({
      method: 'POST',
      credentials: 'same-origin',
      body: '{"email":"a@b.c"}',
      headers: { 'content-type': 'application/json' },
    });
  });

  it('returns undefined for 204', async () => {
    vi.stubGlobal('fetch', respond(204));
    await expect(api('/v1/api-keys/x', { method: 'DELETE' })).resolves.toBeUndefined();
  });

  it('sends a 401 to sign-in with the current page as next', async () => {
    vi.stubGlobal('fetch', respond(401, { error: 'unauthorized' }));
    const err = await api('/v1/me').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).handled).toBe(true);
    expect(navigate).toHaveBeenCalledWith(
      '/login?notice=session-expired&next=%2Fteam%3Ftab%3Dinvites',
    );
  });

  it('sends mfa_required to the 2FA setup page, but not when already there', async () => {
    vi.stubGlobal('fetch', respond(403, { error: 'mfa_required' }));
    await expect(api('/v1/members')).rejects.toMatchObject({ code: 'mfa_required' });
    expect(navigate).toHaveBeenCalledWith(MFA_SETUP_PATH);

    navigate.mockReset();
    window.history.replaceState(null, '', MFA_SETUP_PATH);
    await expect(api('/v1/members')).rejects.toMatchObject({ code: 'mfa_required' });
    expect(navigate).not.toHaveBeenCalled();
  });

  it('does not navigate for other errors and keeps their details', async () => {
    vi.stubGlobal('fetch', respond(429, { error: 'rate_limited', retryAfterSeconds: 12 }));
    const err = (await api('/v1/members').catch((e: unknown) => e)) as ApiError;
    expect(err.handled).toBe(false);
    expect(err.details.retryAfterSeconds).toBe(12);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('copes with a non-JSON error body and with network failures', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('<html>Bad Gateway</html>', { status: 502 })),
    );
    await expect(api('/v1/me')).rejects.toMatchObject({ status: 502, code: 'http_502' });

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(api('/v1/me')).rejects.toMatchObject({ status: 0, code: 'network_error' });
  });
});

describe('apiErrorMessage', () => {
  it.each([
    [
      new ApiError(429, 'rate_limited', { retryAfterSeconds: 7 }),
      'Too many requests. Try again in 7 seconds.',
    ],
    [new ApiError(403, 'forbidden'), 'You do not have permission to do that.'],
    [
      new ApiError(400, 'invalid_request', { issues: [{ path: 'email', message: 'x' }] }),
      'Please check: email.',
    ],
    [new ApiError(500, 'http_500'), 'Something went wrong on our side. Please try again.'],
    [new Error('boom'), 'Something went wrong. Please try again.'],
  ])('maps %o', (error, message) => {
    expect(apiErrorMessage(error)).toBe(message);
  });
});
