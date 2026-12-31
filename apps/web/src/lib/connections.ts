import { z } from 'zod';
import { ApiError, apiErrorMessage } from './api';

/** GET /v1/connections. */
export const connectionSchema = z.object({
  id: z.string(),
  provider: z.string(),
  accountRef: z.string(),
  status: z.string(),
  errorCode: z.string().nullable(),
  lastSyncedAt: z.string().nullable(),
  createdAt: z.string(),
  connectedAt: z.string().nullable(),
});
export const providerSchema = z.object({
  code: z.string(),
  name: z.string(),
  available: z.boolean(),
});
export const connectionsSchema = z.object({
  providers: z.array(providerSchema),
  items: z.array(connectionSchema),
});
export type ConnectionRow = z.infer<typeof connectionSchema>;
export type ProviderRow = z.infer<typeof providerSchema>;

export const startSchema = z.object({
  /** Only an https address is followed. */
  url: z.string().url().startsWith('https://'),
});

export const CONNECTIONS_QUERY_KEY = ['connections'] as const;

const STATUS_LABELS: Record<string, string> = {
  connecting: 'Not finished',
  active: 'Connected',
  needs_reauth: 'Reconnect needed',
  paused: 'Paused',
  error: 'Problem',
  disconnected: 'Disconnected',
};

export const statusLabel = (status: string) => STATUS_LABELS[status] ?? status;

export const needsReconnect = (status: string) => status === 'needs_reauth' || status === 'error';

/** The api decides what a valid address is; the form only refuses an empty or oversized one. */
export const connectSchema = z.object({
  accountRef: z
    .string()
    .trim()
    .min(1, 'Enter your shop address.')
    .max(255, 'Use at most 255 characters.'),
});
export type ConnectValues = z.infer<typeof connectSchema>;

/** `?error=` codes from the api's OAuth callback (apps/api/src/connections/oauth-error.ts). */
const CALLBACK_MESSAGES = new Map<string, string>([
  ['invalid_state', 'That connection link was already used or is not valid. Please start again.'],
  ['expired_state', 'The connection took too long. Please start again.'],
  ['invalid_callback', 'The reply from the tool could not be verified. Please start again.'],
  ['access_denied', 'You cancelled the connection, so nothing was connected.'],
  ['provider_unavailable', 'The tool did not answer. Please try again in a few minutes.'],
  ['exchange_failed', 'The tool refused the connection. Please start again.'],
  ['missing_scopes', 'Not all requested permissions were granted. Approve them all to connect.'],
  ['account_in_use', 'This account is already connected to another company in SyncHub.'],
  ['save_failed', 'The connection could not be saved. Please try again.'],
  ['session_expired', 'You were signed out while connecting. Please start again.'],
  ['forbidden', 'You do not have permission to connect tools.'],
  ['mfa_required', 'Turn on two-factor authentication, then connect again.'],
  ['user_required', 'Tools can only be connected by a signed-in person.'],
]);

/** A Map, so a code from the address bar can never reach an object's built-in members. */
export function callbackMessage(code: string): string {
  return CALLBACK_MESSAGES.get(code) ?? 'The connection did not finish. Please try again.';
}

export function startErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'invalid_account':
        return 'That is not a valid shop address. Use my-shop or my-shop.myshopify.com.';
      case 'provider_not_available':
        return 'This tool is not available right now.';
      case 'too_many_attempts':
        return 'Too many unfinished attempts. Try again in 10 minutes.';
    }
  }
  return apiErrorMessage(error);
}

/** Leaving SyncHub for the provider's approval page. An object so tests can replace it. */
export const browser = {
  assign: (url: string) => window.location.assign(url),
};
