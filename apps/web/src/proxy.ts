import { NextResponse, type NextRequest } from 'next/server';
import { buildCsp } from './lib/csp';
import { isPublicPath, SESSION_COOKIES } from './lib/routes';

/**
 * Runs before every page. It only checks that a session cookie exists; whether the session is
 * valid, and what the user may do, is decided by the api on every call (the app steers, the api
 * enforces). It also sets the per-request CSP nonce.
 */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  const hasSession = SESSION_COOKIES.some((name) => request.cookies.has(name));
  if (!hasSession && !isPublicPath(pathname)) {
    const login = new URL('/login', request.url);
    if (pathname !== '/') login.searchParams.set('next', `${pathname}${search}`);
    return NextResponse.redirect(login);
  }

  const nonce = btoa(crypto.randomUUID());
  const csp = buildCsp(nonce, { dev: process.env.NODE_ENV !== 'production' });
  const headers = new Headers(request.headers);
  headers.set('x-nonce', nonce);
  headers.set('content-security-policy', csp);

  const response = NextResponse.next({ request: { headers } });
  response.headers.set('content-security-policy', csp);
  return response;
}

export const config = {
  // Pages only: the proxied api paths, static assets and health checks are left alone.
  matcher: [
    {
      source: '/((?!api/|v1/|_next/static|_next/image|favicon.ico|icon.svg|healthz).*)',
      missing: [{ type: 'header', key: 'next-router-prefetch' }],
    },
  ],
};
