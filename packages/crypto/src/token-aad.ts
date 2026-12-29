/**
 * Ties an encrypted token to its row and column. The api encrypts
 * with it and the workers decrypt with it, so changing the format makes stored tokens unreadable.
 */
export const tokenAad = (
  tenantId: string,
  connectionId: string,
  column: 'access_token' | 'refresh_token',
) => `tenant:${tenantId}|connection:${connectionId}|${column}`;
