import { isIP } from 'node:net';
import type { IncomingHttpHeaders } from 'node:http';

/**
 * Rebuilds the proxy headers on every request that reaches the web server, before Next sees it.
 *
 * Why: Next's rewrite proxy only sets `x-forwarded-for` when the client did not send one
 * (`??=` in next/dist/server/base-server.js), and the api trusts the web container. Without this,
 * a client picks its own IP and walks around the per-IP login and 2FA rate limits (ADR-022).
 *
 * Rule: the first hop we own decides the client IP. Whatever the client sent is dropped.
 * - Default (dev, or web reached directly): the TCP peer address.
 * - `clientIpHeader` set (production behind Cloudflare Tunnel, e.g. `cf-connecting-ip`): that
 *   header, because the edge overwrites it and the tunnel is the only way in. A value that is not
 *   an IP falls back to the peer address.
 */

/** Headers a client could use to claim an IP, host or scheme. Always removed. */
const SPOOFABLE = [
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-port',
  'x-forwarded-proto',
  'x-real-ip',
  'forwarded',
] as const;

export interface NormalizeOptions {
  /** Lower-case header name set by a trusted edge, or undefined to use the peer address. */
  clientIpHeader?: string | undefined;
}

/** `::ffff:203.0.113.7` → `203.0.113.7`, so the api's rate-limit keys and audit IPs look the same. */
export function unmapIpv4(address: string): string {
  return address.startsWith('::ffff:') && isIP(address.slice(7)) === 4 ? address.slice(7) : address;
}

function single(value: string | string[] | undefined): string | undefined {
  const v = Array.isArray(value) ? value[0] : value;
  return v?.trim() || undefined;
}

/** Works out the client IP. Returns undefined only when there is no usable address at all. */
export function resolveClientIp(
  remoteAddress: string | undefined,
  headers: IncomingHttpHeaders,
  options: NormalizeOptions = {},
): string | undefined {
  if (options.clientIpHeader) {
    const fromEdge = single(headers[options.clientIpHeader]);
    if (fromEdge && isIP(fromEdge)) return unmapIpv4(fromEdge);
  }
  return remoteAddress ? unmapIpv4(remoteAddress) : undefined;
}

/**
 * Mutates `headers` in place: drops every spoofable proxy header, then sets `x-forwarded-for`
 * to the resolved client IP. Next fills host, port and proto itself from the real request.
 * With an edge, the edge's `x-forwarded-proto` is kept if it is plain http or https.
 */
export function normalizeForwardedHeaders(
  remoteAddress: string | undefined,
  headers: IncomingHttpHeaders,
  options: NormalizeOptions = {},
): void {
  const ip = resolveClientIp(remoteAddress, headers, options);
  const edgeProto = options.clientIpHeader ? single(headers['x-forwarded-proto']) : undefined;
  for (const name of SPOOFABLE) delete headers[name];
  if (ip) headers['x-forwarded-for'] = ip;
  if (edgeProto === 'http' || edgeProto === 'https') headers['x-forwarded-proto'] = edgeProto;
}
