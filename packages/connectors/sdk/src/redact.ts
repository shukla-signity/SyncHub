/**
 * Scrubs credentials out of free text before it can reach a log, a DB column or a DLQ entry.
 *
 * Provider SDKs and HTTP clients like to put the request URL, headers or body into their error
 * messages. Those can carry OAuth codes, access tokens or API keys, so every ConnectorError runs
 * its message and cause through here at construction time.
 */

export const REDACTED = '[REDACTED]';

/** Longest message we keep; provider error bodies can be huge HTML pages. */
export const MAX_MESSAGE_LENGTH = 2000;

const PATTERNS: ReadonlyArray<[RegExp, string]> = [
  // Authorization header values: "Bearer abc", "Basic dXNlcjpwYXNz".
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, `$1 ${REDACTED}`],
  // Well-known token prefixes: Shopify, Stripe, Stripe webhook secrets.
  [/\b(?:shp(?:at|ca|pa|ss)|[sr]k_(?:live|test)|whsec)_[A-Za-z0-9]+/g, REDACTED],
  // HubSpot private-app tokens: pat-na1-<uuid>.
  [/\bpat-[a-z]{2,3}\d-[0-9a-f-]{36}\b/gi, REDACTED],
  // Key/value pairs in query strings, JSON, form bodies and header dumps.
  [
    /((?:access[-_]token|refresh[-_]token|id[-_]token|client[-_]secret|api[-_]?key|password|secret|authorization)["']?\s*[:=]\s*["']?)[^\s"'&,;}]+/gi,
    `$1${REDACTED}`,
  ],
  // One-time OAuth values that only matter in a URL.
  [/([?&](?:code|state|hmac|signature)=)[^&\s#"']+/gi, `$1${REDACTED}`],
];

export function redact(text: string): string {
  let out = text;
  for (const [pattern, replacement] of PATTERNS) out = out.replace(pattern, replacement);
  return out.length > MAX_MESSAGE_LENGTH ? `${out.slice(0, MAX_MESSAGE_LENGTH)}…[truncated]` : out;
}

/** A plain, already-redacted description of an underlying error. */
export interface SafeCause {
  name: string;
  message: string;
  code?: string;
}

/**
 * Turns any thrown value into a SafeCause. The original object is deliberately dropped: HTTP
 * client errors often hold the full request config (headers included), and pino would serialise
 * all of it.
 */
export function toSafeCause(err: unknown): SafeCause | undefined {
  if (err === undefined || err === null) return undefined;
  if (err instanceof Error) {
    const code = (err as { code?: unknown }).code;
    return {
      name: err.name,
      message: redact(err.message),
      ...(typeof code === 'string' ? { code } : {}),
    };
  }
  if (typeof err === 'string') return { name: 'NonError', message: redact(err) };
  return { name: 'NonError', message: redact(safeStringify(err)) };
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}
