/** The subset of a Better Auth client error the pages need. */
export type AuthError = { code?: string; status?: number; message?: string } | null | undefined;

const MESSAGES: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: 'Wrong email or password.',
  INVALID_PASSWORD: 'Wrong password.',
  EMAIL_NOT_VERIFIED: 'Please verify your email first. We can send the link again.',
  USER_ALREADY_EXISTS: 'An account with this email already exists. Try signing in.',
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL:
    'An account with this email already exists. Try signing in.',
  PASSWORD_TOO_SHORT: 'The password is too short (at least 12 characters).',
  PASSWORD_TOO_LONG: 'The password is too long.',
  INVALID_TOKEN: 'This link is invalid or has expired. Ask for a new one.',
  TOKEN_EXPIRED: 'This link has expired. Ask for a new one.',
  INVALID_CODE: 'That code is not right. Check your authenticator app and try again.',
  INVALID_BACKUP_CODE: 'That backup code is not valid or was already used.',
  INVALID_TWO_FACTOR_COOKIE: 'Your sign-in attempt expired. Please sign in again.',
};

/**
 * Turns an auth error into a sentence for the user. Unknown errors get a generic message, so
 * nothing internal leaks into the page.
 */
export function authErrorMessage(error: AuthError): string {
  if (!error) return '';
  if (error.status === 429) return 'Too many attempts. Wait a minute and try again.';
  if (error.code && MESSAGES[error.code]) return MESSAGES[error.code]!;
  if (error.status !== undefined && error.status >= 500) {
    return 'Something went wrong on our side. Please try again.';
  }
  return 'That did not work. Please check the details and try again.';
}
