/**
 * Where Better Auth sends the browser after the email link is opened. The link goes to
 * /api/auth/verify-email (proxied), which signs the user in and redirects here; on a bad or expired
 * token it appends `error=…` to this URL. `next` survives so an invite flow can resume.
 */
export function verifyCallbackUrl(next: string): string {
  const params = new URLSearchParams({ status: 'done' });
  if (next !== '/') params.set('next', next);
  return `/verify-email?${params.toString()}`;
}
