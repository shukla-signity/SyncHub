/** Codes the web app turns into a readable message (`/integrations?error=<code>`). */
export type OAuthErrorCode =
  | 'invalid_state'
  | 'expired_state'
  | 'invalid_callback'
  | 'access_denied'
  | 'provider_unavailable'
  | 'exchange_failed'
  | 'missing_scopes'
  | 'account_in_use'
  | 'save_failed'
  | 'session_expired'
  | 'forbidden'
  | 'mfa_required'
  | 'user_required'
  | 'internal_error';

/** A connect attempt that ended for a known reason. Carries only the code, never provider data. */
export class OAuthFlowError extends Error {
  override readonly name = 'OAuthFlowError';
  constructor(readonly code: OAuthErrorCode) {
    super(code);
  }
}
