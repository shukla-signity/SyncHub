import path from 'node:path';
import type { NextConfig } from 'next';

/**
 * Where the web server reaches the api (server side only; the browser never sees it).
 * Rewrites are resolved at build time, so the Docker image is built with API_INTERNAL_URL set.
 */
const apiInternalUrl = process.env.API_INTERNAL_URL ?? 'http://localhost:3000';

/** Headers that do not depend on the request. The nonce-based CSP is set per request in proxy.ts. */
const staticSecurityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
];

const config: NextConfig = {
  output: 'standalone',
  // Trace imports from the monorepo root, so standalone output keeps the `apps/web/server.js`
  // layout the Docker image expects instead of guessing a root from the nearest lockfile.
  outputFileTracingRoot: path.join(import.meta.dirname, '../..'),
  poweredByHeader: false,
  reactStrictMode: true,
  // Same-origin proxy (ADR-019): the browser only talks to this origin, so cookies are first-party
  // and no CORS is needed. The api rebuilds the client IP from X-Forwarded-For (TRUST_PROXY).
  async rewrites() {
    return [
      { source: '/api/auth/:path*', destination: `${apiInternalUrl}/api/auth/:path*` },
      { source: '/v1/:path*', destination: `${apiInternalUrl}/v1/:path*` },
    ];
  },
  async headers() {
    return [{ source: '/:path*', headers: staticSecurityHeaders }];
  },
};

export default config;
