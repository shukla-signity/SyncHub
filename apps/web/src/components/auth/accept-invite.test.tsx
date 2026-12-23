import { describe, expect, it } from 'vitest';
import { ApiError } from '@/lib/api';
import { inviteErrorMessage } from './accept-invite';

describe('inviteErrorMessage', () => {
  it('explains an unusable invitation and names the signed-in email', () => {
    const msg = inviteErrorMessage(new ApiError(400, 'invalid_invitation'), 'b@x.y');
    expect(msg).toMatch(/cannot be used/);
    expect(msg).toContain('b@x.y');
  });

  it('covers the other accept errors and falls back to the shared messages', () => {
    expect(inviteErrorMessage(new ApiError(403, 'email_not_verified'))).toMatch(
      /Verify your email/,
    );
    expect(inviteErrorMessage(new ApiError(409, 'already_a_member'))).toMatch(/already a member/);
    expect(inviteErrorMessage(new ApiError(0, 'network_error'))).toMatch(/Cannot reach/);
  });
});
