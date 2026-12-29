import {
  classifyHttpError,
  classifyUnknown,
  ConnectorError,
  type ErrorKind,
  type HeaderBag,
  isConnectorError,
} from '@synchub/connector-sdk';
import { z } from 'zod';

export const PROVIDER = 'shopify';

/** Statuses that mean something different at Shopify than in the SDK's general mapping. */
const STATUS_OVERRIDES: Readonly<Record<number, { kind: ErrorKind; code: string }>> = {
  402: { kind: 'permanent', code: 'shop_frozen' },
  // Marked as fraudulent. A missing scope is ACCESS_DENIED instead, so reconnecting cannot help.
  403: { kind: 'permanent', code: 'shop_forbidden' },
  423: { kind: 'retryable', code: 'shop_locked' },
  430: { kind: 'permanent', code: 'security_rejection' },
};

const CODE_KINDS: Readonly<Record<string, ErrorKind>> = {
  THROTTLED: 'rate_limited',
  ACCESS_DENIED: 'auth',
  INTERNAL_SERVER_ERROR: 'retryable',
  SHOP_INACTIVE: 'permanent',
  MAX_COST_EXCEEDED: 'permanent',
};
/** When one response has several errors, the one that decides what the worker does. */
const PRIORITY: readonly ErrorKind[] = ['auth', 'permanent', 'rate_limited', 'retryable'];

export function shopifyError(
  kind: ErrorKind,
  code: string,
  message: string,
  extra: { retryAfterMs?: number; cause?: unknown } = {},
): ConnectorError {
  return new ConnectorError({ kind, code, message, provider: PROVIDER, ...extra });
}

export function httpError(status: number, headers?: HeaderBag): ConnectorError {
  return withOverride(classifyHttpError({ status, headers, provider: PROVIDER }));
}

export function classifyShopifyError(err: unknown): ConnectorError {
  // Already classified: keep the original decision.
  return isConnectorError(err) ? err : withOverride(classifyUnknown(err, PROVIDER));
}

function withOverride(err: ConnectorError): ConnectorError {
  const override = STATUS_OVERRIDES[err.httpStatus ?? 0];
  if (!override) return err;
  return new ConnectorError({
    ...override,
    message: err.message,
    provider: PROVIDER,
    httpStatus: err.httpStatus,
  });
}

export const costSchema = z.object({
  requestedQueryCost: z.number(),
  throttleStatus: z.object({
    currentlyAvailable: z.number(),
    restoreRate: z.number().positive(),
  }),
});
export const graphqlErrorsSchema = z.array(
  z.object({ extensions: z.object({ code: z.string().optional() }).optional() }),
);

/** GraphQL failures arrive with HTTP 200. Only their codes are kept: messages can repeat input. */
export function graphqlError(
  errors: z.infer<typeof graphqlErrorsSchema>,
  cost?: z.infer<typeof costSchema>,
): ConnectorError {
  const found = errors.map(({ extensions }) => {
    const code = extensions?.code;
    // No known code usually means the query itself is wrong, so sending it again cannot help.
    return {
      code: code ?? 'graphql_error',
      kind: CODE_KINDS[code ?? ''] ?? ('permanent' as const),
    };
  });
  found.sort((a, b) => PRIORITY.indexOf(a.kind) - PRIORITY.indexOf(b.kind));
  const { kind, code } = found[0]!;
  return shopifyError(kind, code, `Shopify GraphQL error: ${code}`, {
    retryAfterMs: kind === 'rate_limited' ? throttleWaitMs(cost) : undefined,
  });
}

const MIN_THROTTLE_WAIT_MS = 1000;

/** Time until the bucket holds enough points for the same query again. */
function throttleWaitMs(cost?: z.infer<typeof costSchema>): number {
  if (!cost) return MIN_THROTTLE_WAIT_MS;
  const { currentlyAvailable, restoreRate } = cost.throttleStatus;
  const missing = cost.requestedQueryCost - currentlyAvailable;
  return Math.max(MIN_THROTTLE_WAIT_MS, Math.ceil((missing / restoreRate) * 1000));
}
