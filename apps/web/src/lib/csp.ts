/**
 * Content Security Policy for HTML responses. Scripts need the per-request nonce (Next adds it to
 * its own scripts); 'strict-dynamic' lets those load their chunks. Styles allow inline because
 * Radix and Next set style attributes; that is a much smaller risk than inline scripts.
 */
export function buildCsp(nonce: string, opts: { dev: boolean }): string {
  const directives: Record<string, string[]> = {
    'default-src': ["'self'"],
    'script-src': [
      "'self'",
      `'nonce-${nonce}'`,
      "'strict-dynamic'",
      ...(opts.dev ? ["'unsafe-eval'"] : []),
    ],
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:', 'blob:'],
    'font-src': ["'self'"],
    'connect-src': ["'self'", ...(opts.dev ? ['ws:'] : [])],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
    'frame-ancestors': ["'none'"],
  };
  const policy = Object.entries(directives).map(([k, v]) => `${k} ${v.join(' ')}`);
  if (!opts.dev) policy.push('upgrade-insecure-requests');
  return policy.join('; ');
}
