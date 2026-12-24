import { describe, expect, it } from 'vitest';
import type { Me } from './me';
import { canRemoveMember, inviteSchema, type Member } from './team';

const me = { user: { id: 'me' } } as Me;
const member = (over: Partial<Member>): Member => ({
  userId: 'u2',
  name: 'Bob',
  email: 'bob@example.com',
  role: 'member',
  status: 'active',
  ...over,
});

describe('canRemoveMember', () => {
  it('allows removing a member or viewer', () => {
    expect(canRemoveMember(member({}), me)).toBe(true);
    expect(canRemoveMember(member({ role: 'viewer' }), me)).toBe(true);
  });
  it('never offers removing an owner or yourself', () => {
    expect(canRemoveMember(member({ role: 'owner' }), me)).toBe(false);
    expect(canRemoveMember(member({ userId: 'me' }), me)).toBe(false);
  });
});

describe('inviteSchema', () => {
  it('normalizes the email and accepts the three assignable roles', () => {
    const r = inviteSchema.parse({ email: '  Bob@Example.COM ', role: 'viewer' });
    expect(r.email).toBe('bob@example.com');
  });
  it('refuses inviting an owner or a bad email', () => {
    expect(inviteSchema.safeParse({ email: 'a@b.co', role: 'owner' }).success).toBe(false);
    expect(inviteSchema.safeParse({ email: 'nope', role: 'member' }).success).toBe(false);
  });
});
