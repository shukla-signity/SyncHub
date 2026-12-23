import { z } from 'zod';
import type { Me } from './me';

export const ASSIGNABLE_ROLES = ['admin', 'member', 'viewer'] as const;

export const ROLE_LABELS: Record<string, string> = {
  owner: 'Owner',
  admin: 'Admin',
  member: 'Member',
  viewer: 'Viewer',
};

export const ROLE_HINTS: Record<(typeof ASSIGNABLE_ROLES)[number], string> = {
  admin: 'Manages the team, API keys and connections.',
  member: 'Works with the data. Cannot manage people or keys.',
  viewer: 'Read-only access.',
};

export const roleLabel = (role: string) => ROLE_LABELS[role] ?? role;

export const memberSchema = z.object({
  userId: z.string(),
  name: z.string(),
  email: z.string(),
  role: z.string(),
  status: z.string(),
});
export const membersSchema = z.object({ items: z.array(memberSchema) });

export const invitationSchema = z.object({
  id: z.string(),
  email: z.string(),
  role: z.string(),
  expiresAt: z.string(),
});
export const invitationsSchema = z.object({ items: z.array(invitationSchema) });

export type Member = z.infer<typeof memberSchema>;
export type Invitation = z.infer<typeof invitationSchema>;

/** Same shape as the api's POST /v1/invitations. */
export const inviteSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address.').max(254),
  role: z.enum(ASSIGNABLE_ROLES),
});
export type InviteValues = z.infer<typeof inviteSchema>;

/** Owners cannot be removed (the api refuses), and removing yourself would lock you out. */
export function canRemoveMember(member: Member, me: Me): boolean {
  return member.role !== 'owner' && member.userId !== me.user.id;
}

export const MEMBERS_QUERY_KEY = ['members'] as const;
export const INVITATIONS_QUERY_KEY = ['invitations'] as const;
