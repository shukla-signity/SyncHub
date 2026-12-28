/** We never wait longer than this on a provider's say-so; a broken header must not park a job for days. */
export const MAX_RETRY_AFTER_MS = 15 * 60_000;

/**
 * Parses an HTTP Retry-After header (RFC 9110 §10.2.3) into milliseconds from `now`.
 *
 * Accepts delay-seconds ("120", and Shopify's decimal "2.0") or an HTTP-date. Returns undefined
 * when the header is missing or unusable so the caller falls back to computed backoff.
 */
export function parseRetryAfter(
  value: string | null | undefined,
  now: number = Date.now(),
): number | undefined {
  if (value === null || value === undefined) return undefined;
  const v = value.trim();
  if (v === '') return undefined;

  if (/^\d+(?:\.\d+)?$/.test(v)) {
    return clamp(Math.ceil(Number.parseFloat(v) * 1000));
  }

  // Anything else numeric-looking ("-5", "+3", "1e3") is invalid. Without this guard
  // Date.parse("-5") would happily read it as a year.
  if (!/^[A-Za-z]/.test(v)) return undefined;

  const at = Date.parse(v);
  if (Number.isNaN(at)) return undefined;
  return clamp(Math.max(0, at - now));
}

function clamp(ms: number): number {
  return Math.min(ms, MAX_RETRY_AFTER_MS);
}
