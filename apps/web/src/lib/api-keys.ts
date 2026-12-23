import { z } from 'zod';

/** Mirrors the api's API_KEY_SCOPES. */
export const API_KEY_SCOPES = [
  'data:read',
  'data:write',
  'connections:read',
  'connections:write',
] as const;

export const SCOPE_LABELS: Record<(typeof API_KEY_SCOPES)[number], string> = {
  'data:read': 'Read synced data',
  'data:write': 'Write synced data',
  'connections:read': 'See connections',
  'connections:write': 'Manage connections',
};

export const apiKeySchema = z.object({
  id: z.string(),
  name: z.string(),
  prefix: z.string(),
  scopes: z.array(z.string()),
  lastUsedAt: z.string().nullable(),
  expiresAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
  createdAt: z.string(),
});
export const apiKeysSchema = z.object({ items: z.array(apiKeySchema) });
export type ApiKeyRow = z.infer<typeof apiKeySchema>;

/** The response of POST /v1/api-keys: the only time the full key is ever sent. */
export const createdKeySchema = z.object({
  id: z.string(),
  name: z.string(),
  prefix: z.string(),
  scopes: z.array(z.string()),
  expiresAt: z.string().nullable(),
  key: z.string(),
});
export type CreatedKey = z.infer<typeof createdKeySchema>;

/** Form values: expiry stays text until submit so an empty box means "never expires". */
export const createKeySchema = z.object({
  name: z.string().trim().min(1, 'Give the key a name.').max(80, 'Use at most 80 characters.'),
  scopes: z.array(z.enum(API_KEY_SCOPES)).min(1, 'Choose at least one permission.'),
  expiresInDays: z
    .string()
    .trim()
    .refine((v) => v === '' || (/^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 365), {
      message: 'Enter a number of days from 1 to 365, or leave empty.',
    }),
});
export type CreateKeyValues = z.infer<typeof createKeySchema>;

export function toCreateBody(values: CreateKeyValues) {
  return {
    name: values.name,
    scopes: values.scopes,
    ...(values.expiresInDays ? { expiresInDays: Number(values.expiresInDays) } : {}),
  };
}

export type KeyStatus = 'active' | 'revoked' | 'expired';

export function keyStatus(key: ApiKeyRow, now: Date = new Date()): KeyStatus {
  if (key.revokedAt) return 'revoked';
  if (key.expiresAt && new Date(key.expiresAt).getTime() <= now.getTime()) return 'expired';
  return 'active';
}

export const API_KEYS_QUERY_KEY = ['api-keys'] as const;
