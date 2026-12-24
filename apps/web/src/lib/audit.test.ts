import { describe, expect, it } from 'vitest';
import { actorLabel, describeAudit, FORMER_MEMBER, type AuditItem } from './audit';

const item = (over: Partial<AuditItem>): AuditItem => ({
  id: '1',
  action: 'apikey.created',
  actorType: 'user',
  actorUserId: 'u1',
  targetType: null,
  targetId: null,
  createdAt: '2026-12-23T10:00:00.000Z',
  ...over,
});
const names = new Map([['u1', 'Ada']]);

describe('describeAudit', () => {
  it.each([
    ['tenant.created', 'Ada created the company'],
    ['apikey.created', 'Ada created an API key'],
    ['apikey.revoked', 'Ada revoked an API key'],
    ['member.invited', 'Ada invited a team member'],
    ['member.joined', 'Ada joined the company'],
    ['member.removed', 'Ada removed a team member'],
  ])('words %s as a sentence', (action, text) => {
    expect(describeAudit(item({ action }), names)).toBe(text);
  });

  it('falls back to the raw action for one it does not know', () => {
    expect(describeAudit(item({ action: 'thing.done' }), names)).toBe('Ada did "thing.done"');
  });
});

describe('actorLabel', () => {
  it('uses "Former member" for a user who is no longer in the company', () => {
    expect(actorLabel(item({ actorUserId: 'gone' }), names)).toBe(FORMER_MEMBER);
    expect(actorLabel(item({ actorUserId: null }), names)).toBe(FORMER_MEMBER);
  });

  it('names api keys and the system', () => {
    expect(actorLabel(item({ actorType: 'api_key' }), names)).toBe('An API key');
    expect(actorLabel(item({ actorType: 'system', actorUserId: null }), names)).toBe('SyncHub');
  });
});
