import { z } from 'zod';
import type { ConnectorError } from './errors';

/** How a provider throttles us; used by the per-connection rate limiter (M3+). */
export interface RateLimitPolicy {
  /** leaky_bucket: Shopify REST; points: Shopify GraphQL cost; fixed_window: HubSpot/Stripe. */
  strategy: 'leaky_bucket' | 'points' | 'fixed_window';
  /** Bucket size / points / requests per window. */
  capacity: number;
  /** Refill per second (leaky_bucket, points) or window length in seconds (fixed_window). */
  rate: number;
}

export interface ConnectorMeta {
  /** Stable key, matches providers.code in the DB: 'shopify', 'stripe', … */
  provider: string;
  displayName: string;
  /** Pinned provider API version, e.g. '2026-10'. Never "latest". */
  apiVersion: string;
  authType: 'oauth2' | 'oauth2_pkce' | 'shopify_oauth' | 'api_key';
  scopes: readonly string[];
  /** Entities this connector can read, e.g. ['orders', 'customers']. */
  entities: readonly string[];
  rateLimit: RateLimitPolicy;
}

/** Decrypted credentials. Lives only in memory, never logged (see redact.ts). */
export interface TokenSet {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: Date;
  scopes: string[];
}

export interface AuthorizeParams {
  state: string;
  redirectUri: string;
  /** S256 code challenge, only for authType 'oauth2_pkce'. */
  pkceChallenge?: string;
  /** Provider account the user chose, e.g. the *.myshopify.com domain. */
  accountRef?: string;
}

export interface ExchangeParams {
  code: string;
  redirectUri: string;
  pkceVerifier?: string;
  accountRef?: string;
  /** Aborts the HTTP call when the caller's time budget runs out. */
  signal?: AbortSignal;
}

export interface ExchangeResult {
  tokens: TokenSet;
  /** The account the tokens belong to, normalised. Some providers only reveal it here. */
  accountRef: string;
}

export interface CallbackParams {
  /** Every query parameter the provider sent back. Untrusted until verifyCallback says yes. */
  query: Readonly<Record<string, string>>;
  /** The account the user asked to connect, saved with the state. */
  accountRef?: string;
}

/** Everything a connector needs to act for one connection. Built by the caller from the DB. */
export interface ConnectionContext {
  tenantId: string;
  connectionId: string;
  /** Shop domain, Stripe account id, HubSpot portal id… */
  accountRef: string;
  tokens: TokenSet;
}

/** An inbound webhook exactly as received. The raw bytes are needed to verify signatures. */
export interface InboundWebhook {
  /** Lower-cased header names. */
  headers: Record<string, string | undefined>;
  rawBody: Buffer;
}

export const rawEventSchema = z.object({
  /** The provider's own event id; the dedupe key in raw_events. */
  providerEventId: z.string().min(1).max(255),
  topic: z.string().min(1).max(255),
  accountRef: z.string().min(1).max(255),
  /** When the provider says it happened (provider clock, not ours). */
  occurredAt: z.date().optional(),
  payload: z.unknown(),
});
export type RawEvent = z.infer<typeof rawEventSchema>;

export interface WebhookSubscription {
  externalId: string;
  topic: string;
  address: string;
}

export interface Page<T> {
  records: T[];
  /** Undefined when there is nothing more to read. */
  nextCursor?: string;
}

export interface ConnectorAuth {
  /**
   * For providers where the user names the account first (Shopify: the shop domain). Returns the
   * canonical form, or null when it is not valid. Its presence makes accountRef required.
   */
  normalizeAccountRef?(input: string): string | null;
  authorizeUrl(params: AuthorizeParams): string;
  /**
   * Provider-specific proof that the callback is genuine (Shopify: HMAC over the query, and the
   * shop matches the one requested). Must use a timing-safe compare.
   */
  verifyCallback?(params: CallbackParams): boolean;
  /** tokens.scopes must list every scope in meta.scopes that was granted, even if implied. */
  exchangeCode(params: ExchangeParams): Promise<ExchangeResult>;
  /**
   * Swaps the refresh token for new tokens. The provider may rotate the refresh token (Shopify
   * does), so the caller must save the whole result. Providers whose tokens never expire return
   * them unchanged.
   */
  refresh(ctx: ConnectionContext): Promise<TokenSet>;
  revoke(ctx: ConnectionContext): Promise<void>;
}

export interface ConnectorWebhooks {
  /** Topics to subscribe to when an account connects. */
  topics: readonly string[];
  register(
    ctx: ConnectionContext,
    topics: readonly string[],
    address: string,
  ): Promise<WebhookSubscription[]>;
  unregister(ctx: ConnectionContext, externalId: string): Promise<void>;
  list(ctx: ConnectionContext): Promise<WebhookSubscription[]>;
  /** Signature check over the raw body. Must use a timing-safe compare. */
  verify(req: InboundWebhook): boolean;
  /** Only called after verify() returned true. */
  parse(req: InboundWebhook): RawEvent[];
}

/**
 * The contract every provider implements (PLAN §2). Workers depend on this, never on a provider.
 * Methods marked optional arrive in later milestones (backfill M3, write-back M5).
 */
export interface Connector {
  meta: ConnectorMeta;
  auth: ConnectorAuth;
  webhooks: ConnectorWebhooks;
  /** Resumable full read. */
  backfill?(ctx: ConnectionContext, entity: string, cursor?: string): AsyncIterable<Page<unknown>>;
  /** Reconciliation: everything changed since a point in time. */
  fetchUpdatedSince?(
    ctx: ConnectionContext,
    entity: string,
    since: Date,
  ): AsyncIterable<Page<unknown>>;
  /** Idempotent upsert into the provider. */
  write?(
    ctx: ConnectionContext,
    entity: string,
    payload: unknown,
    externalId?: string,
  ): Promise<{ externalId: string }>;
  /** Provider-specific error mapping; usually wraps classifyUnknown with a few overrides. */
  classifyError(err: unknown): ConnectorError;
}
