/** Pages reachable without a session. Everything else needs the session cookie. */
export const PUBLIC_PATHS = [
  '/login',
  '/signup',
  '/verify-email',
  '/forgot-password',
  '/reset-password',
  '/invite/accept',
] as const;

export function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/**
 * Only same-origin relative paths are allowed as a post-login destination, so a crafted
 * `?next=https://evil.example` or `?next=//evil.example` cannot turn login into an open redirect.
 */
export function safeNext(value: string | null | undefined, fallback = '/'): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) {
    return fallback;
  }
  try {
    const url = new URL(value, 'http://internal.invalid');
    if (url.origin !== 'http://internal.invalid') return fallback;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return fallback;
  }
}

/** Better Auth session cookie names (the __Secure- prefix is used over HTTPS in production). */
export const SESSION_COOKIES = ['better-auth.session_token', '__Secure-better-auth.session_token'];
